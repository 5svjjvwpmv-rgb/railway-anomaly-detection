/* ═══════════════════════════════════════
   auth.js — 登录 & 角色权限 & 本地用户库
   用户账号库 rail_users_db、登录会话 rail_session 均存 localStorage（演示用）
═══════════════════════════════════════ */

const AUTH = {

  STORAGE_KEY: 'rail_users_db',
  /** 当前登录用户会话（论文原型：持久化到 localStorage） */
  SESSION_KEY: 'rail_session',

  /** 测试环境固定短信验证码 */
  SMS_DEMO_CODE: '123456',

  // ── 种子用户（首次打开或清空本地库时写入） ──
  // employmentStatus: active | departed（离职后禁止登录）
  defaultUsers: [
    { id: 'seed-admin', username: 'admin', password: 'admin123', role: 'admin', name: '党行健', avatar: '党', phone: '13800000001', employmentStatus: 'active', position: '运维负责人' },
    { id: 'seed-staff1', username: 'staff1', password: 'staff123', role: 'staff', name: '张维修', avatar: '张', phone: '13800138001', employmentStatus: 'active', position: '检修一班' },
    { id: 'seed-staff2', username: 'staff2', password: 'staff123', role: 'staff', name: '李检测', avatar: '李', phone: '13800138002', employmentStatus: 'active', position: '检修二班' },
    { id: 'seed-guest', username: 'guest', password: '', role: 'guest', name: '访客', avatar: '客', phone: '', employmentStatus: 'active', position: '' },
  ],

  // ── 角色配置 ──
  roleConfig: {
    admin: {
      label: '管理员',
      badgeClass: 'role-admin',
      icon: '🛡️',
      nav: [
        { section: '监管概览' },
        { id: 'home', icon: '🏠', label: '首页概览', page: 'pages/home.html' },
        { section: '监管辅助' },
        { id: 'devices', icon: '⚙️', label: '设备管理', page: 'pages/devices.html' },
        { section: '系统管理' },
        { id: 'users', icon: '👥', label: '员工管理', page: 'pages/users.html' },
        { id: 'account', icon: '👤', label: '个人设置', page: 'pages/account.html' },
      ]
    },
    staff: {
      label: '检测人员',
      badgeClass: 'role-staff',
      icon: '🔧',
      nav: [
        { section: '工作台' },
        { id: 'home', icon: '🏠', label: '首页概览', page: 'pages/home.html' },
        { id: 'detect', icon: '🔍', label: '异常检测', page: 'pages/detect.html' },
        { id: 'devices', icon: '⚙️', label: '设备管理', page: 'pages/devices.html' },
        { id: 'results', icon: '📊', label: '结果展示', page: 'pages/results.html' },
        { id: 'history', icon: '📁', label: '历史数据', page: 'pages/history.html' },
        { id: 'account', icon: '👤', label: '个人设置', page: 'pages/account.html' },
      ]
    },
    guest: {
      label: '游客',
      badgeClass: 'role-guest',
      icon: '👁️',
      nav: [
        { section: '展示预览' },
        { id: 'home', icon: '🏠', label: '首页概览', page: 'pages/home.html' },
        { id: 'results', icon: '📊', label: '结果展示', page: 'pages/results.html' },
        { id: 'account', icon: '👤', label: '个人设置', page: 'pages/account.html' },
      ]
    }
  },

  _ensureDb() {
    if (!localStorage.getItem(this.STORAGE_KEY)) {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.defaultUsers));
    }
  },

  /** 读取全部用户并做简单迁移（补全 id、手机号等） */
  getAllUsers() {
    this._ensureDb();
    let users = JSON.parse(localStorage.getItem(this.STORAGE_KEY));
    let changed = false;
    users = users.map((u, i) => {
      const copy = { ...u };
      if (!copy.id) {
        copy.id = 'mig-' + i + '-' + (copy.username || 'x');
        changed = true;
      }
      if (copy.phone === undefined) {
        copy.phone = '';
        changed = true;
      }
      // 旧版缓存可能没有手机号：按 id 或 用户名+角色 从种子数据补全
      const seed =
        this.defaultUsers.find(s => s.id === copy.id) ||
        this.defaultUsers.find(s => s.username === copy.username && s.role === copy.role);
      if (seed && seed.phone && (!copy.phone || String(copy.phone).trim() === '')) {
        copy.phone = seed.phone;
        changed = true;
      }
      if (copy.employmentStatus === undefined) {
        copy.employmentStatus = copy.role === 'guest' ? 'active' : 'active';
        changed = true;
      }
      if (copy.position === undefined) {
        copy.position = seed && seed.position !== undefined ? seed.position : (copy.role === 'guest' ? '' : '未分配');
        changed = true;
      }
      return copy;
    });
    if (changed) this._saveDb(users);
    return users;
  },

  _saveDb(users) {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(users));
  },

  _findByCredentials(username, password, role) {
    return this.getAllUsers().find(u =>
      u.username === username &&
      u.password === password &&
      u.role === role
    );
  },

  _isStaffLike(u) {
    return u && (u.role === 'admin' || u.role === 'staff');
  },

  /** 是否已离职（管理员与检测人员账号，离职后收回系统权限） */
  isDeparted(u) {
    return this._isStaffLike(u) && u.employmentStatus === 'departed';
  },

  /** 登录 */
  login(username, password, role) {
    if (role === 'guest') {
      const guestUser = this.getAllUsers().find(u => u.role === 'guest');
      if (!guestUser) return { ok: false, msg: '系统未配置游客账号' };
      this._saveSession(guestUser);
      return { ok: true, user: guestUser };
    }
    const user = this._findByCredentials(username, password, role);
    if (!user) return { ok: false, msg: '用户名或密码错误' };
    if (this.isDeparted(user)) {
      return { ok: false, msg: '该账号已离职，系统权限已收回。如需恢复请联系管理员。' };
    }
    this._saveSession(user);
    return { ok: true, user };
  },

  /**
   * 注册（手机号 + 验证码；测试固定 123456）
   * role 仅支持 admin / staff
   */
  register({ role, phone, code, username, password, name }) {
    if (role === 'guest') return { ok: false, msg: '游客无需注册，请直接选择游客登录' };
    if (role !== 'admin' && role !== 'staff') return { ok: false, msg: '无效角色' };
    if (code !== this.SMS_DEMO_CODE) return { ok: false, msg: '验证码错误，测试环境请输入 123456' };
    if (!/^1\d{10}$/.test(phone || '')) return { ok: false, msg: '请输入 11 位有效手机号' };
    const uname = (username || '').trim();
    if (uname.length < 2) return { ok: false, msg: '用户名至少 2 个字符' };
    if ((password || '').length < 4) return { ok: false, msg: '密码至少 4 位' };

    const users = this.getAllUsers();
    if (users.some(u => u.phone === phone)) return { ok: false, msg: '该手机号已注册' };
    if (users.some(u => u.username === uname)) return { ok: false, msg: '用户名已被占用' };

    const displayName = (name || '').trim() || uname;
    const avatar = displayName[0] || '用';
    const newUser = {
      id: 'u-' + Date.now(),
      username: uname,
      password,
      role,
      name: displayName,
      avatar,
      phone,
      employmentStatus: 'active',
      position: '未分配'
    };
    users.push(newUser);
    this._saveDb(users);
    return { ok: true, user: newUser };
  },

  /** 忘记密码：手机号 + 角色 + 验证码 */
  resetPassword({ role, phone, code, newPassword }) {
    if (code !== this.SMS_DEMO_CODE) return { ok: false, msg: '验证码错误，测试环境请输入 123456' };
    if (role === 'guest') return { ok: false, msg: '游客账号请直接选择游客登录' };
    if ((newPassword || '').length < 4) return { ok: false, msg: '新密码至少 4 位' };

    const p = String(phone || '').trim();
    const users = this.getAllUsers();
    const idx = users.findIndex(u => String(u.phone || '').trim() === p && u.role === role);
    if (idx === -1) {
      const anyRole = users.find(u => String(u.phone || '').trim() === p);
      if (anyRole && anyRole.role !== role) {
        return {
          ok: false,
          msg: `该手机号绑定的是「${this.roleConfig[anyRole.role].label}」账号，请在上方「账号角色」中选择对应角色后再试。`
        };
      }
      return { ok: false, msg: '未找到该手机号与本角色对应的账号' };
    }

    if (this.isDeparted(users[idx])) {
      return { ok: false, msg: '该账号已离职，无法找回密码。请联系管理员办理复职或新开账号。' };
    }

    users[idx].password = newPassword;
    this._saveDb(users);
    return { ok: true };
  },

  /** 管理员：可管理的员工（管理员 + 检测人员，不含游客） */
  getEmployeesForHR() {
    return this.getAllUsers().filter(u => u.role === 'admin' || u.role === 'staff');
  },

  /** 管理员：入职登记 */
  addEmployee({ name, username, password, phone, role, position }) {
    if (role !== 'admin' && role !== 'staff') return { ok: false, msg: '仅支持管理员或检测人员岗位' };
    const uname = (username || '').trim();
    if (uname.length < 2) return { ok: false, msg: '用户名至少 2 个字符' };
    if ((password || '').length < 4) return { ok: false, msg: '密码至少 4 位' };
    if (!/^1\d{10}$/.test(String(phone || '').trim())) return { ok: false, msg: '请输入 11 位手机号' };
    const users = this.getAllUsers();
    if (users.some(u => u.username === uname)) return { ok: false, msg: '用户名已被占用' };
    if (users.some(u => String(u.phone || '').trim() === String(phone).trim() && u.role !== 'guest')) {
      return { ok: false, msg: '该手机号已被使用' };
    }
    const displayName = (name || '').trim() || uname;
    const row = {
      id: 'u-' + Date.now(),
      username: uname,
      password,
      role,
      name: displayName,
      avatar: displayName[0] || '员',
      phone: String(phone).trim(),
      employmentStatus: 'active',
      position: (position || '').trim() || '未分配'
    };
    users.push(row);
    this._saveDb(users);
    return { ok: true, user: row };
  },

  /** 管理员：岗位调动（角色 / 岗位） */
  transferEmployee(userId, { role, position }) {
    if (role !== 'admin' && role !== 'staff') return { ok: false, msg: '无效角色' };
    const users = this.getAllUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return { ok: false, msg: '用户不存在' };
    const u = users[idx];
    if (u.role !== 'admin' && u.role !== 'staff') return { ok: false, msg: '仅可调动员工账号' };
    if (u.employmentStatus === 'departed') return { ok: false, msg: '该员工已离职，请先办理「复职」再调动' };
    u.role = role;
    if (position !== undefined) u.position = (position || '').trim() || '未分配';
    users[idx] = u;
    this._saveDb(users);
    return { ok: true, user: u };
  },

  /** 管理员：标记离职 */
  markDeparted(userId, actorUserId) {
    if (userId === actorUserId) return { ok: false, msg: '不能将当前登录账号标记为离职' };
    const users = this.getAllUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return { ok: false, msg: '用户不存在' };
    const u = users[idx];
    if (u.role !== 'admin' && u.role !== 'staff') return { ok: false, msg: '仅支持员工账号' };
    u.employmentStatus = 'departed';
    u.departedAt = new Date().toISOString();
    users[idx] = u;
    this._saveDb(users);
    return { ok: true };
  },

  /** 管理员：复职（恢复在职） */
  restoreEmployee(userId) {
    const users = this.getAllUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return { ok: false, msg: '用户不存在' };
    const u = users[idx];
    if (u.role !== 'admin' && u.role !== 'staff') return { ok: false, msg: '仅支持员工账号' };
    u.employmentStatus = 'active';
    delete u.departedAt;
    users[idx] = u;
    this._saveDb(users);
    return { ok: true };
  },

  /**
   * 已登录用户修改用户名 / 密码（需验证当前密码）
   * 游客账号不支持
   */
  updateMyAccount(userId, { currentPassword, newUsername, newPassword }) {
    const users = this.getAllUsers();
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return { ok: false, msg: '用户不存在' };

    const u = users[idx];
    if (u.role === 'guest') return { ok: false, msg: '游客为演示入口，不支持修改账号密码' };
    if (this.isDeparted(u)) return { ok: false, msg: '该账号已离职，无法修改。请联系管理员办理复职。' };
    if (u.password !== currentPassword) return { ok: false, msg: '当前密码错误' };

    const nu = (newUsername || '').trim();
    if (nu && nu !== u.username) {
      if (users.some(x => x.username === nu && x.id !== userId)) {
        return { ok: false, msg: '用户名已被占用' };
      }
      u.username = nu;
    }

    const np = newPassword || '';
    if (np) u.password = np;

    users[idx] = u;
    this._saveDb(users);

    const sessionUser = { ...u };
    this._saveSession(sessionUser);
    return { ok: true, user: sessionUser };
  },

  /** 用本地库最新数据刷新会话中的用户信息（侧边栏展示名等） */
  refreshSessionUser() {
    const cur = this.getUser();
    if (!cur) return null;
    const users = this.getAllUsers();
    let latest = cur.id
      ? users.find(u => u.id === cur.id)
      : users.find(u => u.username === cur.username && u.role === cur.role);
    if (latest) {
      this._saveSession(latest);
      return latest;
    }
    return cur;
  },

  logout() {
    localStorage.removeItem(this.SESSION_KEY);
    sessionStorage.removeItem('rail_user');
    window.location.href = '../login.html';
  },

  getUser() {
    let raw = localStorage.getItem(this.SESSION_KEY);
    if (!raw) {
      const legacy = sessionStorage.getItem('rail_user');
      if (legacy) {
        localStorage.setItem(this.SESSION_KEY, legacy);
        sessionStorage.removeItem('rail_user');
        raw = legacy;
      }
    }
    return raw ? JSON.parse(raw) : null;
  },

  getRole() {
    const user = this.getUser();
    return user ? user.role : null;
  },

  requireAuth() {
    const user = this.getUser();
    if (!user) {
      window.location.href = '../login.html';
      return null;
    }
    const latest = this.refreshSessionUser() || user;
    if (this.isDeparted(latest)) {
      localStorage.removeItem(this.SESSION_KEY);
      sessionStorage.removeItem('rail_user');
      window.location.href = '../login.html?reason=departed';
      return null;
    }
    return latest;
  },

  requireRole(allowedRoles) {
    const role = this.getRole();
    if (!allowedRoles.includes(role)) return false;
    return true;
  },

  _saveSession(user) {
    localStorage.setItem(this.SESSION_KEY, JSON.stringify(user));
    sessionStorage.removeItem('rail_user');
  },

  getNav() {
    const role = this.getRole();
    return role ? this.roleConfig[role].nav : [];
  },

  getRoleConfig() {
    const role = this.getRole();
    return role ? this.roleConfig[role] : null;
  }
};
