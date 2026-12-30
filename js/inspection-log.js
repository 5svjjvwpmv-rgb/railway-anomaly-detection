/* ═══════════════════════════════════════
   inspection-log.js — 检测记录（后端 SQLite API）
═══════════════════════════════════════ */

const InspectionLog = {
  API_BASE: 'http://localhost:8000',

  /** 故障类型下拉可选项（与模型结论对齐，并补充常见项） */
  faultTypes: ['正常', '内圈故障', '外圈故障', '滚动体故障', '早期磨损', '其他异常'],

  _url(path) {
    return `${this.API_BASE}${path}`;
  },

  async _fetchJson(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(text || `HTTP ${res.status}`);
    }
    return res.json();
  },

  /** 将模型返回的 conclusion 归一到下拉选项 */
  normalizeFaultType(conclusion) {
    const c = (conclusion || '').trim();
    if (this.faultTypes.includes(c)) return c;
    if (c.includes('内圈')) return '内圈故障';
    if (c.includes('外圈')) return '外圈故障';
    if (c.includes('滚动体')) return '滚动体故障';
    if (c.includes('正常')) return '正常';
    if (c.includes('磨损')) return '早期磨损';
    return '其他异常';
  },

  /**
   * 从设备下拉文案解析线路、站点，如：轴承 A-01（1号线·西直门）
   */
  parseDevice(deviceStr) {
    const raw = deviceStr || '';
    const name = raw.split('（')[0].trim() || raw;
    const m = raw.match(/（([^）]+)）/);
    const inner = m ? m[1].trim() : '';
    const segs = inner.split(/[·、]/).map((s) => s.trim()).filter(Boolean);
    return {
      deviceShort: name,
      line: segs[0] || '',
      station: segs.slice(1).join('·') || inner,
    };
  },

  /** 从设备文案提取编号，如「轴承 A-01」→ A-01 */
  extractDeviceCode(deviceStr) {
    const { deviceShort } = this.parseDevice(deviceStr);
    const m = String(deviceShort || '').match(/([A-Za-z]+-\d+)/);
    if (m) return m[1].toUpperCase();
    return String(deviceShort || '').trim() || '—';
  },

  riskLevelFromFault(faultType, modelConclusion) {
    const ft = faultType || '';
    const mc = modelConclusion || '';
    if (ft === '正常' || mc.includes('正常')) return '低';
    if (ft === '早期磨损' || ft === '其他异常') return '中';
    return '高';
  },

  inferRiskLevel(log) {
    if (log.riskLevel) return log.riskLevel;
    if (log.risk_level) return log.risk_level;
    return this.riskLevelFromFault(log.faultType || log.fault_type, log.modelConclusion || log.model_conclusion);
  },

  maintenanceSuggestionFromFault(faultType) {
    const map = {
      正常: '设备运行趋势良好，按既有巡检计划执行即可。',
      内圈故障: '建议缩短巡检周期，优先安排轴承内圈磨损复核与润滑检查。',
      外圈故障: '建议关注座圈与负载工况，安排外圈裂纹与安装同轴度复核。',
      滚动体故障: '建议检查滚动体剥落与保持架磨损，评估是否更换轴承组件。',
      早期磨损: '建议加强润滑与振动趋势跟踪，必要时安排拆解抽检。',
      其他异常: '请结合现场振动、温度与噪声复核，并按规程安排复检。',
    };
    return map[faultType] || map['其他异常'];
  },

  _parseDetails(details) {
    if (!details) return {};
    try {
      const o = JSON.parse(details);
      if (o && typeof o === 'object' && !Array.isArray(o)) return o;
    } catch {
      /* 非 JSON 则当作纯文本 */
    }
    return { text: String(details) };
  },

  _detailsPayload(entry) {
    const meta = {};
    ['faultTime', 'imgType', 'remark', 'operatorName', 'operatorUsername'].forEach((k) => {
      if (entry[k]) meta[k] = entry[k];
    });
    if (!Object.keys(meta).length) return entry.details || '';
    const existing = this._parseDetails(entry.details);
    return JSON.stringify({ ...existing, ...meta });
  },

  _toApiPayload(entry) {
    return {
      id: entry.id,
      recorded_at: entry.recordedAt || entry.recorded_at || new Date().toISOString(),
      device_code: entry.deviceCode || entry.device_code || '',
      device_label: entry.deviceLabel || entry.device_label || '',
      line: entry.line || '',
      station: entry.station || '',
      fault_type: entry.faultType || entry.fault_type || '',
      model_conclusion: entry.modelConclusion || entry.model_conclusion || '',
      confidence: entry.confidence != null ? Number(entry.confidence) : null,
      risk_level: entry.riskLevel || entry.risk_level || '',
      details: this._detailsPayload(entry),
      suggestion: entry.suggestion || entry.maintenanceSuggestion || '',
      scores: entry.scores || {},
      channel: entry.channel || entry.imgType || '',
    };
  },

  _fromApiRow(row) {
    if (!row) return row;
    const meta = this._parseDetails(row.details);
    return {
      id: row.id,
      recordedAt: row.recorded_at,
      recorded_at: row.recorded_at,
      deviceCode: row.device_code,
      device_code: row.device_code,
      deviceLabel: row.device_label,
      device_label: row.device_label,
      line: row.line,
      station: row.station,
      faultType: row.fault_type,
      fault_type: row.fault_type,
      modelConclusion: row.model_conclusion,
      model_conclusion: row.model_conclusion,
      confidence: row.confidence,
      riskLevel: row.risk_level,
      risk_level: row.risk_level,
      details: meta.text || row.details,
      suggestion: row.suggestion,
      maintenanceSuggestion: row.suggestion,
      scores: row.scores || {},
      channel: row.channel,
      faultTime: meta.faultTime,
      imgType: meta.imgType || row.channel,
      remark: meta.remark,
      operatorName: meta.operatorName,
      operatorUsername: meta.operatorUsername,
    };
  },

  async add(entry) {
    const body = this._toApiPayload(entry);
    const saved = await this._fetchJson(this._url('/records'), {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return this._fromApiRow(saved);
  },

  async getAll() {
    const rows = await this._fetchJson(this._url('/records'));
    return Array.isArray(rows) ? rows.map((r) => this._fromApiRow(r)) : [];
  },

  async getRecent(n = 50) {
    const rows = await this._fetchJson(this._url(`/records/recent?n=${encodeURIComponent(n)}`));
    return Array.isArray(rows) ? rows.map((r) => this._fromApiRow(r)) : [];
  },

  async getTodayByRecorded(n) {
    const rows = await this._fetchJson(this._url('/records/today'));
    const list = Array.isArray(rows) ? rows.map((r) => this._fromApiRow(r)) : [];
    return n ? list.slice(0, n) : list;
  },

  async queryFiltered({ deviceCode, faultType } = {}) {
    const dc = (deviceCode || '').trim().toLowerCase();
    const ft = (faultType || '').trim();
    const params = new URLSearchParams();
    if (ft) params.set('fault_type', ft);
    if (dc && !dc.includes('%')) params.set('device_code', deviceCode.trim());
    const qs = params.toString();
    let rows = await this._fetchJson(this._url(`/records${qs ? `?${qs}` : ''}`));
    let list = Array.isArray(rows) ? rows.map((r) => this._fromApiRow(r)) : [];
    if (dc) {
      list = list.filter((r) => {
        const code = String(r.deviceCode || this.extractDeviceCode(r.deviceLabel || '') || '').toLowerCase();
        const label = String(r.deviceLabel || '').toLowerCase();
        return code.includes(dc) || label.includes(dc);
      });
    }
    if (ft) list = list.filter((r) => r.faultType === ft);
    return list;
  },

  /** 本周起始（周一 00:00，本地时区） */
  startOfWeekMonday(d = new Date()) {
    const x = new Date(d);
    const day = x.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    x.setDate(x.getDate() + diff);
    x.setHours(0, 0, 0, 0);
    return x;
  },
};
