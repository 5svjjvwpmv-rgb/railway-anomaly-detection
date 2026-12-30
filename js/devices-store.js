/* ═══════════════════════════════════════
   devices-store.js — 设备清单（localStorage，论文原型）
═══════════════════════════════════════ */

const DeviceStore = {
  KEY: 'rail_devices_db',

  seedRows() {
    return [
      { id: 'd-a01', code: 'A-01', type: '轴承', line: '1号线', station: '西直门站', status: '异常' },
      { id: 'd-b03', code: 'B-03', type: '电机', line: '2号线', station: '国贸站', status: '预警' },
      { id: 'd-c02', code: 'C-02', type: '齿轮箱', line: '3号线', station: '望京站', status: '正常' },
      { id: 'd-d01', code: 'D-01', type: '制动系统', line: '1号线', station: '天安门站', status: '检修中' },
      { id: 'd-e05', code: 'E-05', type: '轴承', line: '10号线', station: '惠新西街站', status: '异常' },
    ];
  },

  init() {
    if (!localStorage.getItem(this.KEY)) {
      localStorage.setItem(this.KEY, JSON.stringify(this.seedRows()));
    }
  },

  getAll() {
    this.init();
    try {
      return JSON.parse(localStorage.getItem(this.KEY) || '[]');
    } catch {
      return [];
    }
  },

  _save(list) {
    localStorage.setItem(this.KEY, JSON.stringify(list));
  },

  /** 与检测页下拉一致：`类型 编号（线路·站点）` */
  optionValue(d) {
    const st = String(d.station || '').replace(/站$/, '');
    return `${d.type} ${d.code}（${d.line}·${st}）`;
  },

  add(row) {
    const list = this.getAll();
    const id = 'd-' + Date.now();
    list.push({
      id,
      code: String(row.code || '').trim(),
      type: String(row.type || '').trim(),
      line: String(row.line || '').trim(),
      station: String(row.station || '').trim(),
      status: String(row.status || '正常').trim(),
    });
    this._save(list);
    return id;
  },

  update(id, patch) {
    const list = this.getAll();
    const i = list.findIndex((x) => x.id === id);
    if (i === -1) return false;
    const cur = list[i];
    list[i] = {
      ...cur,
      ...patch,
      code: patch.code !== undefined ? String(patch.code).trim() : cur.code,
      type: patch.type !== undefined ? String(patch.type).trim() : cur.type,
      line: patch.line !== undefined ? String(patch.line).trim() : cur.line,
      station: patch.station !== undefined ? String(patch.station).trim() : cur.station,
      status: patch.status !== undefined ? String(patch.status).trim() : cur.status,
    };
    this._save(list);
    return true;
  },

  remove(id) {
    this._save(this.getAll().filter((x) => x.id !== id));
  },
};
