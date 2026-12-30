/* ═══════════════════════════════════════
   theme.js — 日间/夜间主题切换
═══════════════════════════════════════ */

const THEME = {

  // 读取已保存的主题
  init() {
    const saved = localStorage.getItem('rail_theme') || 'dark';
    this.apply(saved);
    this._updateToggle(saved);
  },

  // 切换
  toggle() {
    const current = localStorage.getItem('rail_theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    this.apply(next);
    this._updateToggle(next);
    localStorage.setItem('rail_theme', next);
  },

  // 应用主题
  apply(theme) {
    if (theme === 'light') {
      document.body.classList.add('light');
    } else {
      document.body.classList.remove('light');
    }
    localStorage.setItem('rail_theme', theme);
  },

  // 更新切换按钮状态
  _updateToggle(theme) {
    const sw = document.getElementById('themeSwitch');
    const lbl = document.getElementById('themeLabel');
    if (!sw) return;
    if (theme === 'light') {
      sw.classList.add('on');
      if (lbl) lbl.textContent = '☀️ 日间模式';
    } else {
      sw.classList.remove('on');
      if (lbl) lbl.textContent = '🌙 夜间模式';
    }
  }
};
