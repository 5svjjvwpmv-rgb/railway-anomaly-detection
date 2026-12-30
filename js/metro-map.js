/**
 * 北京地铁线路图上的风险/异常站点叠加层（论文原型：PNG 示意图 + 锚点，无需 SVG 拓扑）。
 * - 坐标：优先加载 data/beijing-metro-markers.json（nx/ny 为相对 PNG 宽高的 0~1）；
 *   本地 file:// 打开时 fetch 常失败，自动回落到下方内置锚点。
 * - 告警：优先请求 METRO_MAP.ALERTS_URL（GET JSON）；否则演示数据；
 *   并与后端检测归档（InspectionLog API）合并（归档中非「正常」→ 对应站点红点/黄点）。
 *   接口示例：[{ "stationId": "xizhimen", "status": "error", "detail": "轴承内圈故障" }]
 *   status: error | warn | maintenance | normal
 */

const METRO_MAP = {
  MARKERS_URL: '../data/beijing-metro-markers.json',

  /** fetch 不可用时使用（与 data/beijing-metro-markers.json 保持一致，便于离线演示） */
  DEFAULT_STATIONS: [
    { id: 'xizhimen', name: '西直门', nx: 0.378, ny: 0.405 },
    { id: 'guomao', name: '国贸', nx: 0.585, ny: 0.472 },
    { id: 'beijingnan', name: '北京南站', nx: 0.492, ny: 0.714 },
    { id: 'huixinxijie', name: '惠新西街南口', nx: 0.505, ny: 0.318 },
    { id: 'tiananmen', name: '天安门东', nx: 0.498, ny: 0.448 },
    { id: 'xidan', name: '西单', nx: 0.455, ny: 0.455 },
    { id: 'dongzhimen', name: '东直门', nx: 0.538, ny: 0.382 },
    { id: 'wangjing', name: '望京', nx: 0.548, ny: 0.292 },
    { id: 'zhongguancun', name: '中关村', nx: 0.412, ny: 0.358 },
    { id: 'wukesong', name: '五棵松', nx: 0.398, ny: 0.498 },
    { id: 'shuangjing', name: '双井', nx: 0.562, ny: 0.505 },
    { id: 'yizhuang', name: '亦庄桥', nx: 0.598, ny: 0.642 },
    { id: 'gongzhufen', name: '公主坟', nx: 0.428, ny: 0.468 }
  ],
  /** 设为后端地址即可对接真实检测，例如 '/api/metro-alerts' */
  ALERTS_URL: null,
  POLL_MS: 12000,
  img: null,
  overlay: null,
  stations: [],

  async init(imgEl, overlayEl) {
    this.img = imgEl;
    this.overlay = overlayEl;
    if (!this.img || !this.overlay) return;

    /* file:// 下浏览器禁止对本地路径 fetch，会先抛 Cross origin 红错；直接使用内置锚点，避免刷屏 */
    const isFile = typeof location !== 'undefined' && location.protocol === 'file:';
    if (isFile) {
      this.stations = this.DEFAULT_STATIONS.slice();
    } else {
      try {
        const res = await fetch(this.MARKERS_URL);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        this.stations = data.stations || [];
      } catch (e) {
        console.warn('[METRO_MAP] 无法加载 markers JSON，已改用内置锚点（可改用本地 HTTP 服务加载 data 目录）', e);
        this.stations = this.DEFAULT_STATIONS.slice();
      }
    }
    await this.refresh();
    setInterval(() => this.refresh(), this.POLL_MS);
    window.addEventListener('resize', () => this._layout());
  },

  async refresh() {
    const alerts = await this.fetchAlerts();
    this.render(alerts);
  },

  async fetchAlerts() {
    let base = {};
    if (this.ALERTS_URL) {
      try {
        const r = await fetch(this.ALERTS_URL, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const list = await r.json();
        (Array.isArray(list) ? list : []).forEach((row) => {
          if (row.stationId) base[row.stationId] = row;
        });
      } catch (e) {
        console.warn('[METRO_MAP] 接口不可用，使用演示数据', e);
        base = this._demoAlerts();
      }
    } else {
      base = this._demoAlerts();
    }
    const fromLog = await this._alertsFromInspectionLog();
    return { ...base, ...fromLog };
  },

  _normStationToken(str) {
    return String(str || '')
      .replace(/地铁站|客运/g, '')
      .replace(/站$/g, '')
      .replace(/\s+/g, '')
      .trim();
  },

  _stationFromDeviceLabel(label) {
    if (typeof InspectionLog !== 'undefined' && InspectionLog.parseDevice) {
      const p = InspectionLog.parseDevice(label || '');
      const tail = [p.line, p.station].filter(Boolean).join('');
      return tail || p.station || '';
    }
    const m = String(label || '').match(/（([^）]+)）/);
    if (!m) return '';
    const parts = m[1].split(/[·、]/).map(s => s.trim()).filter(Boolean);
    return parts.slice(1).join('·') || m[1];
  },

  _resolveMarkerId(stationText) {
    const needle = this._normStationToken(stationText);
    if (!needle) return null;
    const sorted = [...this.stations].sort(
      (a, b) => this._normStationToken(b.name).length - this._normStationToken(a.name).length
    );
    for (const s of sorted) {
      const mn = this._normStationToken(s.name);
      if (!mn) continue;
      if (needle === mn || needle.includes(mn) || mn.includes(needle)) return s.id;
    }
    return null;
  },

  _statusFromFaultType(faultType, riskLevel) {
    if (faultType === '早期磨损' || riskLevel === '中') return 'warn';
    return 'error';
  },

  /** 检测归档 → 站点告警（每条线路取该站最新一条异常） */
  async _alertsFromInspectionLog() {
    let logs = [];
    try {
      if (typeof InspectionLog !== 'undefined' && InspectionLog.getAll) {
        logs = await InspectionLog.getAll();
      }
      if (!Array.isArray(logs)) logs = [];
    } catch (e) {
      console.warn('[METRO_MAP] 检测归档不可用', e);
      return {};
    }

    const out = {};
    const seen = new Set();
    for (const log of logs) {
      if (!log || !log.faultType || log.faultType === '正常') continue;
      const stationRaw = (log.station || '').trim() || this._stationFromDeviceLabel(log.deviceLabel);
      const markerId = this._resolveMarkerId(stationRaw);
      if (!markerId || seen.has(markerId)) continue;
      seen.add(markerId);

      const status = this._statusFromFaultType(
        log.faultType,
        log.riskLevel || (typeof InspectionLog !== 'undefined' ? InspectionLog.inferRiskLevel(log) : '')
      );
      const detail = [
        log.deviceCode ? String(log.deviceCode) : '',
        log.faultType,
        log.recordedAt ? new Date(log.recordedAt).toLocaleString('zh-CN', { hour12: false }) : ''
      ]
        .filter(Boolean)
        .join(' · ');

      out[markerId] = { status, detail };
    }
    return out;
  },

  _demoAlerts() {
    return {
      xizhimen: { status: 'error', detail: '轴承 A-01 · 内圈故障' },
      guomao: { status: 'warn', detail: '电机 B-03 · 早期磨损预警' },
      beijingnan: { status: 'maintenance', detail: '轮对系统计划检修' },
      huixinxijie: { status: 'error', detail: '齿轮箱 A-02 · 外圈故障' },
    };
  },

  render(alertsMap) {
    this.overlay.innerHTML = '';
    const frag = document.createDocumentFragment();
    let abnormal = 0;

    for (const s of this.stations) {
      const row = alertsMap[s.id];
      const status = row && row.status ? row.status : 'normal';
      if (status !== 'normal') abnormal += 1;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'metro-marker metro-marker--' + status;
      btn.style.left = s.nx * 100 + '%';
      btn.style.top = s.ny * 100 + '%';
      const detail = row && row.detail ? row.detail : '';
      btn.title = detail ? `${s.name} · ${this._statusLabel(status)} · ${detail}` : `${s.name} · ${this._statusLabel(status)}`;
      btn.setAttribute('aria-label', btn.title);
      frag.appendChild(btn);
    }

    this.overlay.appendChild(frag);
    const badge = document.getElementById('metroMapLiveBadge');
    if (badge) {
      badge.textContent = abnormal > 0 ? `演示 · ${abnormal} 处标注` : '演示 · 示意正常';
      badge.classList.toggle('metro-live-pulse', abnormal > 0);
    }
    this._layout();
  },

  _statusLabel(st) {
    const m = { error: '异常', warn: '预警', maintenance: '检修', normal: '正常' };
    return m[st] || st;
  },

  _layout() {
    /* 占位：若将来容器与图比例不一致可在此校正 */
  },

  /**
   * 校准坐标：控制台执行 METRO_MAP.enableCalibrate()，再点击线路图，
   * 每次点击会在控制台打印 { nx, ny }，填入 beijing-metro-markers.json。
   */
  enableCalibrate() {
    const wrap = this.img && this.img.closest('.metro-map-stack');
    if (!wrap || !this.img) return;
    const handler = (e) => {
      if (e.target !== this.img) return;
      const r = this.img.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width;
      const ny = (e.clientY - r.top) / r.height;
      console.log('[METRO_MAP 校准]', { nx: +nx.toFixed(4), ny: +ny.toFixed(4) });
    };
    wrap.addEventListener('click', handler);
    console.log('[METRO_MAP] 已开启校准：点击图片可复制控制台里的 nx/ny 到 JSON');
    return () => wrap.removeEventListener('click', handler);
  },
};
