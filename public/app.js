/* ============================================================
   明窗·智学舱 · 前端（无构建，原生 ES 模块）
   三端：孩子 / 家长 / 运营
   ============================================================ */

const $root = document.getElementById('root');
const $modal = document.getElementById('modal-root');
const $toast = document.getElementById('toast-root');

const S = {
  token: null,
  user: null,
  meta: null,
  accounts: [],
  tab: { child: 'home', parent: 'today', admin: 'overview', repairer: 'tickets' },
  kid: { overview: null, chat: [], chatView: [], plusOpen: false, tipClosed: false, room: null, rewards: null, zone: null, session: null, signals: null, parse: null, lastReply: null, objections: [], rules: null, virtualRoom: null, roomDevices: null, mode: '写作业', sub: null },
  parent: { childId: null, overview: null, objections: null, parse: null, children: [], corrections: null, notifications: [], boundary: null, subscription: null, templates: [], sub: null },
  pendingOcr: null,
  admin: { data: null, audit: null, families: null, familyId: null, famView: 'list', devView: 'list', devFamilyId: null, devFilter: 'all', alertFilter: 'all', ticketFilter: 'all', config: null, content: null, tone: null, subscriptions: null, compliance: null },
  repairer: { me: null, stats: null, tickets: [], reports: [], filter: 'open', draftImage: null },
  spec: { overview: null, links: null, machines: null, levels: null, redlines: null, scenarios: null, flags: null }
};

const TODAY = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

/* ------------------------------- 工具 ------------------------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = (iso) => {
  if (!iso) return '—';
  const d = new Date(new Date(iso).getTime() + 8 * 3600e3);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
const roleLabel = { child: '孩子端', parent: '家长端', admin: '管理端', repairer: '维修端' };
const APP_FEATURES = 'width=430,height=860,menubar=no,toolbar=no,scrollbars=no';
const isAppRole = (role) => role === 'child' || role === 'parent' || role === 'repairer';
const appPathForRole = (role) => `/app/${role}`;
const appRoleFromPath = () => (/^\/app\/(child|parent|repairer)\/?$/.exec(location.pathname) || [])[1] || null;
// 三端会话各自独立：主网页（只登管理端）、孩子端、家长端各存各的 token，可同时登录互不影响
const authKey = () => `xc_token_${appRoleFromPath() || 'admin'}`;

let installPrompt = null;
const standaloneRole = appRoleFromPath();
if (standaloneRole === 'child' || standaloneRole === 'parent') {
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = standaloneRole === 'child' ? '/manifest-child.webmanifest' : '/manifest-parent.webmanifest';
  document.head.appendChild(manifest);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(
      standaloneRole === 'child' ? '/sw-child.js' : '/sw-parent.js',
      { scope: `/app/${standaloneRole}` }
    ).catch(() => {});
  }
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
const ROLE_TABS = {
  child: [
    { key: 'home', label: '首页', icon: '⌂', group: '主线' },
    { key: 'chat', label: 'AI陪伴', icon: '◌', group: '主线' },
    { key: 'shop', label: '商城', icon: '✦', group: '我的' },
    { key: 'mine', label: '我的', icon: '◐', group: '我的' }
  ],
  parent: [
    { key: 'today', label: '首页', icon: '◇', group: '每天' },
    { key: 'study', label: '学习', icon: '✎', group: '每天' },
    { key: 'device', label: '设备', icon: '▣', group: '管理' },
    { key: 'mine', label: '我的', icon: '⚙', group: '管理' }
  ],
  admin: [
    { key: 'overview', label: '数据大屏', icon: '◈', group: '总览' },
    { key: 'families', label: '家庭管理', icon: '⌂', group: '家庭与账号' },
    { key: 'devices', label: '设备激活', icon: '▣', group: '设备运维' },
    { key: 'alerts', label: '设备告警', icon: '!', group: '设备运维' },
    { key: 'repairers', label: '维修人员', icon: '⚙', group: '设备运维' },
    { key: 'repair-reports', label: '维修上报', icon: '📷', group: '设备运维' },
    { key: 'subs', label: '订阅管理', icon: '¥', group: '商业与合规' },
    { key: 'orders', label: '订单管理', icon: '⇄', group: '商业与合规' }
  ],
  repairer: [
    { key: 'tickets', label: '我的工单', icon: '▣', group: '工作' },
    { key: 'report', label: '现场上报', icon: '📷', group: '工作' },
    { key: 'me', label: '我的', icon: '⚙', group: '工作' }
  ]
};

/** 维修客服（role_scope='support'）只能看到这一页。 */
const SUPPORT_TABS = ['alerts'];

function visibleAdminTabs() {
  if (S.user?.roleScope === 'support') return ROLE_TABS.admin.filter((t) => SUPPORT_TABS.includes(t.key));
  return ROLE_TABS.admin;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `请求失败（${res.status}）`);
    err.code = data?.error?.code;
    err.status = res.status;
    err.payload = data?.error;
    throw err;
  }
  return data;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $toast.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function openModal({ title, sub = '', body = '', footer = '' }) {
  $modal.innerHTML = `
    <div class="modal-mask" data-act="modal-mask">
      <div class="modal" role="dialog">
        <div class="modal-hd">
          <div><h3>${title}</h3>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
          <button class="close-x" data-act="close-modal">×</button>
        </div>
        <div class="modal-bd">${body}</div>
        ${footer ? `<div class="modal-ft">${footer}</div>` : ''}
      </div>
    </div>`;
}
const closeModal = () => { $modal.innerHTML = ''; };

/** 语音只在本机转文字，不上传音频。 */
function startVoiceInput(targetId, autoSend = false) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('这个浏览器不支持语音识别，请直接输入', '');
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  toast('在听…说完自动变成文字', '');
  rec.onresult = (e) => {
    const text = String(e.results[0][0].transcript || '').trim();
    const el = document.getElementById(targetId);
    if (el) el.value = text;
    if (text && autoSend) sendChat(text, 'voice');
  };
  rec.onerror = () => toast('没听清，再说一次或直接输入', 'bad');
  rec.start();
}

/** 拍照只在本机做文字识别；没有本地识别能力时请用户手动抄字，原图不上传。 */
function pickLocalImage({ targetId, autoSend = false }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.capture = 'environment';
  input.style.display = 'none';
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    let text = '';
    if ('TextDetector' in window) {
      try {
        const bitmap = await createImageBitmap(file);
        const found = await new window.TextDetector().detect(bitmap);
        text = found.map((r) => r.rawValue || '').filter(Boolean).join('\n').trim();
        bitmap.close?.();
      } catch { /* 浏览器不支持时由用户手动填入 */ }
    }
    S.pendingOcr = { targetId, autoSend };
    openModal({
      title: '照片转成文字',
      sub: '图片只在本机处理，不会上传原文件',
      body: `<textarea class="textarea" id="ocr-text" placeholder="把照片上的题目或作答写进来">${esc(text)}</textarea>`,
      footer: `<button class="btn btn-primary" data-act="ocr-confirm">${autoSend ? '问小满' : '放进作答框'}</button>`
    });
  };
  document.body.appendChild(input);
  input.click();
}

/* ============================================================
   登录
   ============================================================ */
async function boot() {
  S.token = localStorage.getItem(authKey()) || null;
  if (!S.accounts.length) {
    try { S.accounts = (await api('/api/auth/accounts')).accounts; } catch { /* ignore */ }
  }
  if (S.token) {
    try {
      const me = await api('/api/auth/me');
      S.user = me.user;
      await afterLogin();
      return;
    } catch {
      S.token = null;
      localStorage.removeItem(authKey());
    }
  }
  renderLogin();
}

function renderLogin() {
  const appRole = appRoleFromPath();
  if (appRole) return renderAppLogin(appRole);
  return renderPortalLogin();
}

function renderPortalLogin(mode = 'login') {
  const isRegister = mode === 'register';
  const card = isRegister ? `
        <h2>注册</h2>
        <p class="sub">已有管理账号？<button class="link-btn" data-act="show-login">登录</button></p>
        <div class="field">
          <label>登录账号（3-24 位字母 / 数字 / 下划线）</label>
          <input class="input" id="reg-user" placeholder="repair02" autocomplete="username" />
        </div>
        <div class="field">
          <label>密码（4-20 位，不含空格）</label>
          <input class="input" id="reg-pin" type="password" placeholder="至少 4 位" autocomplete="new-password" />
        </div>
        <div class="field">
          <label>身份</label>
          <select class="select" id="reg-scope">
            <option value="support" selected>维修客服</option>
            <option value="admin">运营管理员</option>
          </select>
        </div>
        <div class="login-error" id="login-error"></div>
        <button class="btn btn-primary btn-block" data-act="admin-register">注册并进入管理端</button>` : `
        <h2>登录</h2>
        <p class="sub">还没有管理账号？<button class="link-btn" data-act="show-admin-register">注册</button></p>
        <div class="field">
          <label>账号</label>
          <input class="input" id="login-user" placeholder="3-24 位字母 / 数字 / 下划线" autocomplete="username" />
        </div>
        <div class="field">
          <label>密码（演示统一 1234）</label>
          <input class="input" id="login-pin" type="password" placeholder="4-20 位，不含空格" autocomplete="current-password" />
        </div>
        <div class="login-error" id="login-error"></div>
        <button class="btn btn-primary btn-block" data-act="login">进入管理端</button>`;
  $root.innerHTML = `
  <div class="login">
    <div class="login-brand">
      <div class="brand-top">
        <div class="brand-logo">明</div>
        <div>
          <div class="brand-name">明窗·智学舱</div>
          <div class="brand-sub">小学生家庭学习辅助平台</div>
        </div>
      </div>
      <div class="login-hero">
        <h1>一张桌子，<br/>一个<em>愿意留下来</em>的伴。</h1>
        <p class="lead">它不是一台会打分的机器，而是一个会说话、会商量、也会让步的伴。
        孩子愿意坐下来，是因为有人陪，不是因为有人管。</p>
        <div class="hero-points">
          <div class="hero-point"><i>1</i><span>小满不催、不评判，在你写不动的时候说一句“先歇会儿吧”。</span></div>
          <div class="hero-point"><i>2</i><span>三个区划清权限：学习区认真看，生活区合上镜头，私人区物理断开。</span></div>
          <div class="hero-point"><i>3</i><span>今天的计划不由任何一方单方面定，孩子能讲价，家长能一键回。</span></div>
        </div>
      </div>
      <div class="login-foot"><span>二〇二六年十二月</span><span>本地演示版 · 数据不出这台机器</span></div>
    </div>

    <div class="login-form">
      <div class="login-panel">${card}</div>
      <div class="login-panel" style="margin-top:12px">
        <h3 style="margin:0 0 10px">打开各端</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-ghost" data-act="open-app" data-role="child">👧 孩子端</button>
          <button class="btn btn-ghost" data-act="open-app" data-role="parent">👨‍👩‍👧 家长端</button>
          <button class="btn btn-ghost" data-act="open-app" data-role="repairer">🛠 维修端</button>
        </div>
        <p class="login-tip" style="margin-top:8px">孩子端 / 家长端 / 维修端是独立 App 窗口，点击后单独打开，和管理端互不影响。</p>
      </div>
    </div>
  </div>`;
}

function renderRepairerLogin() {
  $root.innerHTML = `
  <div class="app-login role-repairer">
    <div class="app-login-card">
      <div class="app-login-mark">修</div>
      <h2>维修端登录</h2>
      <p>输入运维管理员分配给你的维修账号。</p>
      <div class="field">
        <label>账号</label>
        <input class="input" id="login-user" placeholder="wang" autocomplete="username" />
      </div>
      <div class="field">
        <label>密码（演示账号统一 1234）</label>
        <input class="input" id="login-pin" type="password" placeholder="1234" autocomplete="current-password" />
      </div>
      <div class="login-error" id="login-error"></div>
      <button class="btn btn-primary btn-block" data-act="login">进入维修端</button>
    </div>
  </div>`;
}

function renderAppLogin(role) {
  if (role === 'repairer') return renderRepairerLogin();
  const accounts = S.accounts.filter((a) => a.role === role);
  const isKid = role === 'child';
  $root.innerHTML = `
  <div class="app-login role-${role}">
    <div class="app-login-card">
      <div class="app-login-mark">${isKid ? '明' : '陪'}</div>
      <h2>${isKid ? '孩子端登录' : '家长端登录'}</h2>
      <p>${isKid ? '选你自己，或者输入家长给你的账号。' : '选家里的大人，或者输入账号。还没有账号？注册一个。'}</p>
      <div class="account-grid">
        ${accounts.map((a) => `
          <button class="account-card" data-act="pick-account" data-username="${esc(a.username)}">
            <div class="avatar ${a.role}">${esc(a.avatar || a.name[0])}</div>
            <div class="account-meta"><strong>${esc(a.name)}</strong><span>${esc(a.hint)}</span></div>
          </button>`).join('')}
      </div>
      <div class="field">
        <label>账号</label>
        <input class="input" id="login-user" placeholder="${isKid ? 'xiaoyu' : 'mama'}" autocomplete="username" />
      </div>
      <div class="field">
        <label>密码${isKid ? '（演示账号统一 1234）' : ''}</label>
        <input class="input" id="login-pin" type="password" placeholder="1234" autocomplete="current-password" />
      </div>
      <div class="login-error" id="login-error"></div>
      <button class="btn btn-primary btn-block" data-act="login">进入${roleLabel[role]}</button>
      ${isKid
        ? '<p class="login-tip">还没有你的账号？让家长在家长端「我的」里添加你，再把账号告诉你。</p>'
        : '<button class="btn btn-ghost btn-block" data-act="show-register">注册新的家长账号</button>'}
    </div>
  </div>`;
}

function renderAppRegister() {
  $root.innerHTML = `
  <div class="app-login role-parent">
    <div class="app-login-card">
      <div class="app-login-mark">陪</div>
      <h2>家长注册</h2>
      <p>注册后会自动创建你的家庭。进去之后在「我的」里添加孩子，孩子的账号就是他登录孩子端的账号。</p>
      <div class="field">
        <label>怎么称呼你</label>
        <input class="input" id="reg-name" placeholder="比如：陈女士" />
      </div>
      <div class="field">
        <label>登录账号（3-24 位字母 / 数字 / 下划线）</label>
        <input class="input" id="reg-user" placeholder="chenmama" autocomplete="username" />
      </div>
      <div class="field">
        <label>密码（4-20 位，不含空格）</label>
        <input class="input" id="reg-pin" type="password" placeholder="至少 4 位" autocomplete="new-password" />
      </div>
      <div class="field">
        <label>再输一次密码</label>
        <input class="input" id="reg-pin2" type="password" autocomplete="new-password" />
      </div>
      <div class="login-error" id="login-error"></div>
      <button class="btn btn-primary btn-block" data-act="register">注册并进入家长端</button>
      <button class="btn btn-ghost btn-block" data-act="show-login">返回登录</button>
    </div>
  </div>`;
}

async function doRegister() {
  const errEl = document.getElementById('login-error');
  const name = document.getElementById('reg-name')?.value.trim();
  const username = document.getElementById('reg-user')?.value.trim();
  const pin = document.getElementById('reg-pin')?.value || '';
  const pin2 = document.getElementById('reg-pin2')?.value || '';
  if (!errEl) return;
  if (!name || !username || !pin) { errEl.textContent = '称呼、账号、密码都要填'; return; }
  if (pin !== pin2) { errEl.textContent = '两次输入的密码不一致'; return; }
  try {
    const out = await api('/api/auth/register', { method: 'POST', body: { name, username, pin } });
    S.token = out.token;
    S.user = out.user;
    localStorage.setItem(authKey(), out.token);
    await afterLogin();
  } catch (e) {
    errEl.textContent = e.message;
  }
}

async function doAdminRegister() {
  const errEl = document.getElementById('login-error');
  const username = document.getElementById('reg-user')?.value.trim();
  const pin = document.getElementById('reg-pin')?.value || '';
  const roleScope = document.getElementById('reg-scope')?.value || 'support';
  if (!errEl) return;
  if (!username || !pin) { errEl.textContent = '账号和密码都要填'; return; }
  try {
    const out = await api('/api/auth/admin-register', { method: 'POST', body: { username, pin, roleScope } });
    S.token = out.token;
    S.user = out.user;
    localStorage.setItem(authKey(), out.token);
    await afterLogin();
  } catch (e) {
    errEl.textContent = e.message;
  }
}

function openAppWindow(role) {
  const url = appPathForRole(role);
  const win = window.open(url, `xc_${role}`, APP_FEATURES);
  if (win) return win;
  // 弹窗被浏览器拦截时，退化为新标签页打开，保证三个端仍能“单独跳出来”
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return null;
}

function renderLauncher(role) {
  const label = roleLabel[role] || 'App';
  $root.innerHTML = `
  <div class="launcher">
    <div class="launcher-card">
      <div class="launcher-mark">明</div>
      <h2>${label}已单独打开</h2>
      <p>它在自己的 App 窗口里，不占这个页面。关掉窗口后可以从这里重新打开。</p>
      <button class="btn btn-primary btn-block" data-act="open-app" data-role="${role}">重新打开 ${label}</button>
      <button class="btn btn-ghost btn-block" data-act="logout">退出登录</button>
    </div>
  </div>`;
}

async function doLogin(username, pin, popup = null) {
  const errEl = document.getElementById('login-error');
  try {
    const out = appRoleFromPath() === 'repairer'
      ? await api('/api/auth/repairer-login', { method: 'POST', body: { username, pin } })
      : await api('/api/auth/login', { method: 'POST', body: { username, pin } });
    if (!appRoleFromPath() && isAppRole(out.user.role)) {
      if (errEl) errEl.textContent = `请到${roleLabel[out.user.role]} App 里登录`;
      return;
    }
    S.token = out.token;
    S.user = out.user;
    localStorage.setItem(authKey(), out.token);
    if (popup && !popup.closed) {
      popup.location.href = appPathForRole(out.user.role);
      renderLauncher(out.user.role);
      return;
    }
    await afterLogin();
  } catch (e) {
    if (popup && !popup.closed) popup.close();
    if (errEl) errEl.textContent = e.message;
  }
}

async function afterLogin() {
  const role = S.user.role;
  const appRole = appRoleFromPath();
  if (isAppRole(role) && !appRole) {
    renderLauncher(role);
    return;
  }
  if (appRole && appRole !== role) {
    $root.innerHTML = `<div class="launcher"><div class="launcher-card"><h2>入口不对</h2><p>这个窗口是 ${roleLabel[appRole]}，当前登录的是 ${roleLabel[role]}。</p><button class="btn btn-ghost" data-act="logout">退出重新登录</button></div></div>`;
    return;
  }
  S.meta = await api('/api/meta/bootstrap');
  if (S.user.roleScope === 'support' && !SUPPORT_TABS.includes(S.tab.admin)) S.tab.admin = 'alerts';
  if (S.user.role === 'child') await loadKid();
  if (S.user.role === 'parent') await loadParent();
  if (S.user.role === 'admin')   await loadAdmin();
  if (S.user.role === 'repairer') await loadRepairer();
  renderShell();
  window.scrollTo(0, 0);
}

/** 仿真器写入新数据后，静默刷新当前视图，不打断正在输入的字段。 */
let refreshingData = false;
async function refreshCurrentData() {
  if (!S.user || refreshingData) return;
  const active = document.activeElement;
  if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return;
  refreshingData = true;
  const box = document.querySelector('.mobile-scroll');
  const boxTop = box ? box.scrollTop : 0;
  const pageTop = window.scrollY;
  try {
    if (S.user.role === 'child') await loadKid();
    else if (S.user.role === 'parent') await loadParent();
    else if (S.user.role === 'admin') await loadAdmin();
    else if (S.user.role === 'repairer') await loadRepairer();
    renderShell();
    const next = document.querySelector('.mobile-scroll');
    if (next) next.scrollTop = boxTop;
    window.scrollTo(0, pageTop);
  } catch {
    /* 下一次数据事件再试，不打断当前操作 */
  } finally {
    refreshingData = false;
  }
}
window.addEventListener('xc:data', () => { refreshCurrentData(); });

/* ============================================================
   外壳
   ============================================================ */
const VIEW_META = {
  child: {
    home: ['首页', '今日任务与专注陪伴'], chat: ['AI陪伴', '与小满的问答'],
    shop: ['商城', '专注币兑换内容'],
    mine: ['我的', '约定、设备与隐私']
  },
  parent: {
    today: ['首页', '今日概览与协商'], study: ['学习', '作业录入与批改'],
    device: ['设备', '设备与监护'], mine: ['我的', '约定、通知与账号']
  },
  admin: {
    overview: ['数据大屏', '平台运行态势与多端数据总览'],
    families: ['家庭管理', '家庭 → 家长 / 孩子 → 互联'],
    devices: ['设备激活', '注册、审核、换绑、诊断'],
    alerts: ['设备告警', '家长反馈与派发工单'],
    subs: ['订阅管理', '三种套餐、续费与退款'],
    orders: ['订单管理', '硬件购买与订阅流水'],
    repairers: ['维修人员', '维修团队台账、在岗状态与工单负载'],
    'repair-reports': ['维修上报', '维修人员拍照上报的现场情况']
  },
  repairer: {
    tickets: ['我的工单', '指派给我的设备维修工单'],
    report: ['现场上报', '拍照上报维修现场给管理后台'],
    me: ['我的', '我的维修人员信息']
  }
};

let lastAnimatedView = '';

function renderShell() {
  const role = S.user.role;
  if (isAppRole(role)) {
    $root.innerHTML = renderMobileShell(role);
    return;
  }
  const tabs = role === 'admin' ? visibleAdminTabs() : ROLE_TABS[role];
  const [title, sub] = VIEW_META[role][S.tab[role]] || ['', ''];
  $root.innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand-top">
        <div class="brand-logo">明</div>
        <div>
          <div class="brand-name">明窗·智学舱</div>
          <div class="brand-sub">${roleLabel[role]}</div>
        </div>
      </div>
      <nav class="nav">
        ${tabs.map((t, i) => `
          ${t.group && tabs[i - 1]?.group !== t.group ? `<div class="nav-group">${esc(t.group)}</div>` : ''}
          <button class="nav-item ${S.tab[role] === t.key ? 'active' : ''}" data-act="tab" data-tab="${t.key}">
            <span class="ico">${t.icon}</span><span class="label">${t.label}</span>
          </button>`).join('')}
      </nav>
      <div class="sidebar-foot">
        <div class="who">
          <div class="avatar ${role === 'parent' ? 'parent' : role === 'admin' ? 'admin' : ''}">${esc(S.user.avatar || S.user.name[0])}</div>
          <div class="who-meta"><strong>${esc(S.user.name)}</strong><span>${roleLabel[role]}${S.user.grade ? ` · ${S.user.grade} 年级` : ''}</span></div>
          <button class="logout" data-act="logout">退出</button>
        </div>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <div><h2>${title}</h2><div class="sub">${sub}</div></div>
        <div class="topbar-right">${topRight(role)}</div>
      </header>
      <div class="content">${renderBody(role)}</div>
    </div>
  </div>`;
  const viewKey = `${role}:${S.tab[role]}`;
  if (viewKey !== lastAnimatedView) {
    lastAnimatedView = viewKey;
    if (role === 'admin' && S.tab.admin === 'overview') requestAnimationFrame(animateCockpitNumbers);
  }
}

function animateCockpitNumbers() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.ckpi-num').forEach((el) => {
    const raw = String(el.textContent || '').trim();
    const match = raw.match(/^(\d+(?:\.\d+)?)(%?)$/);
    if (!match) return;
    const target = Number(match[1]);
    const suffix = match[2] || '';
    const decimals = match[1].includes('.') ? 1 : 0;
    const started = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - started) / 650);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = `${(target * eased).toFixed(decimals)}${suffix}`;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function renderMobileShell(role) {
  const tabs = ROLE_TABS[role];
  const effTab = role === 'child' && S.kid.sub ? (KID_SUBS[S.kid.sub]?.tab || S.tab[role]) : S.tab[role];
  const head = role === 'parent' ? parentMobileHeader() : '';
  return `
  <div class="shell mobile-shell role-${role}">
    <div class="mobile-stage">
      ${head}
      <div class="mobile-scroll">${renderBody(role)}</div>
      <nav class="mobile-nav">
        ${tabs.map((t) => `
          <button class="${effTab === t.key ? 'active' : ''}" data-act="tab" data-tab="${t.key}">
            <span class="m-ico">${t.icon}</span><span>${t.label}</span>
          </button>`).join('')}
      </nav>
    </div>
  </div>`;
}

function topRight(role) {
  if (role === 'child') {
    const coins = S.kid.rewards?.coins ?? S.kid.overview?.rewards?.coins ?? 0;
    const showCoins = S.kid.overview?.band?.ui?.showCoins !== false;
    return `${showCoins ? `<span class="chip gold coin-chip">专注币 ${coins}</span>` : ''}
      <span class="chip">${esc(S.kid.overview?.band?.label || '')}</span>`;
  }
  if (role === 'parent') {
    return `<span class="chip line">${esc(S.parent.overview?.child?.name || '')} · ${S.parent.overview?.child?.grade || ''} 年级</span>
      <span class="chip">${esc(S.parent.overview?.band?.label || '')}</span>`;
  }
  if (role === 'repairer') {
    const st = { active: '在岗', leave: '休假', off: '离职' }[S.repairer.me?.status] || '';
    const open = S.repairer.stats?.open || 0;
    return `<span class="chip green">${esc(st)}</span><span class="chip ${open ? 'red' : 'green'}">待处理 ${open}</span>`;
  }
  const o = S.admin.data?.overview;
  const unacked = S.user.roleScope === 'support'
    ? (S.admin.data?.alerts || []).filter((a) => !a.ack).length
    : (o?.unackedAlerts ?? 0);
  return S.user.roleScope === 'support'
    ? `<span class="chip ${unacked ? 'red' : 'green'}">未处理告警 ${unacked}</span>`
    : `<span class="chip ${o?.unackedAlerts ? 'red' : 'green'}">未处理告警 ${o?.unackedAlerts ?? 0}</span>
    <span class="chip">在线率 ${o?.onlineRate ?? 0}%</span>`;
}

function renderBody(role) {
  if (role === 'child') return renderKid(S.tab.child);
  if (role === 'parent') return renderParent(S.tab.parent);
  if (role === 'repairer') return renderRepairer(S.tab.repairer);
  return renderAdmin(S.tab.admin);
}

/* ============================================================
   孩子端
   ============================================================ */
async function loadKid(childId) {
  const q = childId ? `?child_id=${childId}` : '';
  const [overview, chat, zone, rewards, rules, objections, virtualRoom, notifications, roomDevices] = await Promise.all([
    api('/api/child/overview' + q),
    api('/api/child/chat' + q),
    api('/api/child/zone' + q),
    api('/api/child/rewards' + q),
    api('/api/child/rules' + q),
    api('/api/child/objections' + q),
    api('/api/child/room' + q),
    api('/api/child/notifications' + q),
    api('/api/child/room-devices' + q)
  ]);
  S.kid.overview = overview;
  S.kid.chat = chat.messages;
  S.kid.zone = zone;
  S.kid.rewards = rewards;
  S.kid.rules = rules;
  S.kid.objections = objections.objections;
  S.kid.virtualRoom = virtualRoom;
  S.kid.notifications = notifications.notifications;
  S.kid.roomDevices = roomDevices;
  if (!S.kid.signals) {
    S.kid.signals = { position: 'desk', posture: 'upright', ink: 'true', screen: 'study', sound: 'environment', plan: 'true', activity: '' };
  }
}

function taskCard(t, i, total) {
  const st = t.status;
  return `
  <div class="task ${st === 'done' ? 'done' : st === 'doing' ? 'doing' : ''}" draggable="true" data-task-id="${t.id}">
    <div class="t-bar ${esc(t.subject)}"></div>
    <div class="t-no">${i + 1}</div>
    <div class="t-main">
      <div class="t-title-row">
        <span class="t-title">${esc(t.title)}</span>
        ${i < 3 ? '<span class="chip line">先做这科</span>' : ''}
        ${st === 'done' ? '<span class="status-pill done">已完成</span>' : st === 'doing' ? '<span class="status-pill doing">进行中</span>' : ''}
      </div>
      <div class="t-meta">
        <span>${esc(t.subject)}</span><span>约 ${t.est_minutes} 分钟</span>
        ${t.kp_ids?.length ? `<span class="chip line">${esc(kpName(t.kp_ids[0]))}</span>` : ''}
        ${t.segments ? `<span class="chip gold">已拆 ${t.segments.length} 段</span>` : ''}
      </div>
    </div>
    <div class="t-actions">
      <button class="icon-btn" title="往前挪" data-act="move-task" data-id="${t.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="icon-btn" title="往后挪" data-act="move-task" data-id="${t.id}" data-dir="1" ${i === total - 1 ? 'disabled' : ''}>↓</button>
      <button class="btn btn-sm btn-ghost" data-act="task-talk" data-id="${t.id}">我有话说</button>
      <button class="btn btn-sm btn-ghost" data-act="task-hint" data-id="${t.id}">提示</button>
      <button class="btn btn-sm ${st === 'doing' ? 'btn-primary' : 'btn-soft'}" data-act="task-start" data-id="${t.id}">${st === 'done' ? '再做一次' : st === 'doing' ? '继续' : '开始'}</button>
    </div>
  </div>`;
}

function kpName(id) {
  const map = {
    kp_m_g3_1: '两位数退位减法', kp_m_g3_3: '长方形周长', kp_c_g3_1: '词语书写',
    kp_c_g3_2: '课文朗读', kp_c_g3_3: '概括段意', kp_e_g3_2: '课文朗读', kp_c_g1_1: '拼音与生字', kp_m_g1_1: '十以内加减'
  };
  return map[id] || '知识点';
}

const KID_SUBS = {
  tasks: { title: '今日任务', tab: 'home', ico: '📝', sub: '一件一件来，做完就行' },
  focus: { title: '专注陪伴', tab: 'home', ico: '⏱️', sub: '小满陪着你，慢慢来' },
  rules: { title: '家庭时间规则', tab: 'mine', ico: '📘', sub: '写下来的约定，大家都要守' },
  nego: { title: '可协商事项', tab: 'mine', ico: '🗣️', sub: '想调整的，都可以商量' },
  feedback: { title: '协商反馈', tab: 'mine', ico: '📨', sub: '说出去的话，都有回应' },
  devices: { title: '设备与隐私', tab: 'mine', ico: '🏠', sub: '看得见的保护，用得放心' }
};

function renderKid(tab) {
  const o = S.kid.overview;
  if (!o) return '<div class="card"><div class="card-bd muted">正在加载…</div></div>';
  if (S.kid.sub && KID_SUBS[S.kid.sub]) {
    const bodies = {
      tasks: kidTaskListCard() + kidFreeCard(),
      focus: kidFocusPage(),
      rules: kidRulesCard(),
      nego: kidNegoCard(),
      feedback: kidFeedbackCard(),
      devices: kidDevicesCard()
    };
    return kidSubHead(S.kid.sub) + `<div class="kid-page">${bodies[S.kid.sub] || ''}</div>`;
  }
  if (tab === 'chat') return kidChat();
  if (tab === 'shop') return kidRoom();
  if (tab === 'mine') return kidMine();
  return kidHome();
}

function kidSubBadge(key) {
  const o = S.kid.overview;
  if (key === 'tasks') {
    const done = o.tasks.filter((t) => t.status === 'done').length;
    return `${done}/${o.tasks.length} 件`;
  }
  if (key === 'focus') return S.kid.session ? (S.kid.session.state === 'paused' ? '已暂停' : '进行中') : '未开始';
  if (key === 'rules') return `${(S.kid.rules?.rules || []).length} 条约定`;
  if (key === 'nego') return '点击调整';
  if (key === 'feedback') return `${(S.kid.objections || []).length} 条记录`;
  if (key === 'devices') return `${(S.kid.roomDevices?.devices || []).length} 台设备`;
  return '';
}

function kidSubHead(key) {
  const sub = KID_SUBS[key] || { title: '', tab: 'home', ico: '✦', sub: '' };
  return `
  <div class="kid-sub-wrap">
    <div class="kid-sub-head">
      <button class="kid-back" data-act="kid-back" aria-label="返回">←</button>
      <span class="kid-sub-crumb">${sub.tab === 'home' ? '首页' : '我的'} · ${esc(sub.title)}</span>
    </div>
    <div class="mine-hero sub-hero">
      <span class="sub-hero-ico">${sub.ico}</span>
      <div class="mine-hero-info">
        <b>${esc(sub.title)}</b>
        <small>${esc(sub.sub)}</small>
      </div>
      <span class="sub-hero-badge">${esc(kidSubBadge(key))}</span>
    </div>
  </div>`;
}

function kidHome() {
  const o = S.kid.overview;
  const name = o.child?.name || '';
  const g = o.greeting;
  const tasks = o.tasks;
  const done = tasks.filter((t) => t.status === 'done').length;
  const remain = Math.max(0, tasks.length - done);
  const session = S.kid.session;
  const r = S.kid.rewards || {};
  const coins = r.coins ?? 0;
  const free = o.plan?.freeMinutes || 0;
  const bigTask = !tasks.length ? { v: '0', u: '先安排任务' } : remain ? { v: remain, u: '件待完成' } : { v: '💯', u: '全部完成' };
  return `
  <div class="kid-home home-fun">
    <div class="fun-hero">
      <span class="fun-blob b1"></span><span class="fun-blob b2"></span><span class="fun-blob b3"></span>
      <span class="fun-spark s1">✦</span><span class="fun-spark s2">✦</span><span class="fun-spark s3">✦</span>
      <div class="fun-hero-top">
        <span class="fun-smile">😊</span>
        <h2>HI，${esc(name)}</h2>
      </div>
      <div class="fun-hero-sub">${esc(g.text)}</div>
      <img class="fun-hero-mascot" src="/mascot.png" alt="小满" />
      <span class="fun-sticker st1">🌿</span><span class="fun-sticker st2">🌟</span>
    </div>

    <div class="fun-shortcuts">
      ${[
        { view: 'tasks', ico: '📝', tone: 'c-blue', l: '今日任务' },
        { view: 'focus', ico: '⏱️', tone: 'c-gold', l: '专注陪伴' },
        { tab: 'chat', ico: '💬', tone: 'c-green', l: 'AI陪伴' },
        { tab: 'shop', ico: '🎁', tone: 'c-pink', l: '商城' }
      ].map((s) => `
        <button class="fun-sc" data-act="${s.tab ? 'tab' : 'kid-nav'}" data-${s.tab ? 'tab' : 'view'}="${s.tab || s.view}">
          <span class="fun-sc-ico ${s.tone}">${s.ico}</span><span>${s.l}</span>
        </button>`).join('')}
    </div>

    <div class="fun-duo">
      <button class="fun-card yellow" data-act="kid-nav" data-view="tasks">
        <b>今日任务</b>
        <span class="fun-tag">已完成 ${done}/${tasks.length} 件</span>
        <div class="fun-big">${bigTask.v}<small>${bigTask.u}</small></div>
        <span class="fun-go">GO →</span>
        <span class="fun-sticker st3">🌱</span>
      </button>
      <button class="fun-card green" data-act="kid-nav" data-view="focus">
        <b>专注陪伴</b>
        <span class="fun-tag">${session ? (session.state === 'paused' ? '已暂停 · 点回去继续' : '专注进行中') : '开始任务就有小满陪'}</span>
        <div class="fun-big">${r.focusedMinutes ?? 0}<small>分钟</small></div>
        <span class="fun-go">去查看</span>
        <span class="fun-sticker st4">🐝</span>
      </button>
    </div>

    <div class="mine-card">
      <div class="mine-card-hd"><h3>今日数据</h3><span class="mine-top-chip">🪙 ${coins} 专注币</span></div>
      <div class="mine-stats">
        ${[
          { ico: '✅', tone: 'green', v: `${done}/${tasks.length}`, u: '', l: '今日任务' },
          { ico: '⏱️', tone: 'blue', v: r.focusedMinutes ?? 0, u: '分', l: '专注时长' },
          { ico: '🪙', tone: 'gold', v: coins, u: '枚', l: '专注币' },
          { ico: '🌤️', tone: 'violet', v: free, u: '分', l: '自由额度' }
        ].map((s) => `
          <div class="mine-stat">
            <span class="mine-stat-ico ${s.tone}">${s.ico}</span>
            <b>${esc(String(s.v))}<small>${s.u}</small></b>
            <span>${s.l}</span>
          </div>`).join('')}
      </div>
      <button class="btn btn-primary home-cta" data-act="kid-nav" data-view="${session ? 'focus' : 'tasks'}">
        ${session ? '回到专注陪伴' : tasks.length ? '开始今日任务' : '去看看任务'}
      </button>
    </div>
  </div>`;
}

function kidTaskListCard() {
  const o = S.kid.overview;
  const tasks = o.tasks;
  const done = tasks.filter((t) => t.status === 'done').length;
  const plan = o.plan || {};
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>任务清单</h3><span class="mine-top-chip">${done}/${tasks.length} 件已完成</span></div>
    <div class="mine-body">
      <div class="task-list">
        ${tasks.length ? tasks.map((t, i) => taskCard(t, i, tasks.length)).join('') : '<div class="notice">今天还没有任务。等爸爸妈妈录一句，或者自己去书房安排。</div>'}
      </div>
      <div class="notice">拖卡片或按上下箭头换顺序；觉得太多或太难，按「我有话说」。${esc(plan.sleep_at || '21:30')} 到点就休息。</div>
    </div>
  </div>`;
}

function kidFreeCard() {
  const o = S.kid.overview;
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>自由时间额度</h3><span class="mine-top-chip">${o.plan?.freeMinutes || 0} 分钟</span></div>
    <div class="mine-body">
      <div class="tiny muted">提前做完就能攒下来。这里是你的自由额度，不是奖励分数。</div>
      <div class="row wrap" style="gap:6px">
        <button class="btn btn-sm btn-soft" data-act="free-redeem" data-kind="late_start_10">换明早晚 10 分钟开始</button>
        <button class="btn btn-sm btn-ghost" data-act="free-redeem" data-kind="weekend_20">换周末多玩 20 分钟</button>
      </div>
    </div>
  </div>`;
}

function kidFocusPage() {
  const s = S.kid.session;
  if (!s) {
    return `
    <div class="mine-card">
      <div class="mine-card-hd"><h3>还没有开始专注</h3></div>
      <div class="mine-body">
        <div class="notice">去「今日任务」挑一件，按「开始」，小满就会陪着你。</div>
        <button class="btn btn-primary" data-act="kid-nav" data-view="tasks">去挑一件任务</button>
      </div>
    </div>`;
  }
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>当前专注</h3><span class="mine-top-chip">${s.state === 'paused' ? '已暂停' : '进行中'}</span></div>
    <div class="mine-body">${focusPanel(s)}</div>
  </div>`;
}

function focusPanel(s) {
  const mins = Math.round(s.focused_minutes || 0);
  const p = Math.min(100, Math.round((mins / (s.planned_minutes || 15)) * 100));
  return `
  <div class="focus-box">
    <div class="focus-ring" style="--p:${p}"><div class="inner"><strong>${mins}</strong><span>/ ${s.planned_minutes} 分钟</span></div></div>
    <div class="focus-side">
      <div class="row"><b>${esc(taskTitle(s.task_id))}</b><span class="chip line">${s.state === 'paused' ? '暂停中' : '进行中'}</span></div>
      <div class="chip-row" style="margin-top:6px">
        ${['写作业', '看书', '提问', '休息'].map((m) => `<button class="chip-btn ${(S.kid.mode || '写作业') === m ? 'active' : ''}" data-act="focus-mode" data-mode="${m}">${m}</button>`).join('')}
      </div>
      <div class="meter"><i style="width:${p}%"></i></div>
      <div class="tiny muted">小满陪着你，想歇就按暂停。走开一会儿没关系。</div>
      <div class="row wrap" style="gap:6px;margin-top:2px">
        <button class="btn btn-sm btn-soft" data-act="focus-tick" data-preset="good" data-distracted="none">专注 1 分钟</button>
        <button class="btn btn-sm btn-ghost" data-act="focus-tick" data-preset="slouch" data-distracted="light">有点驼背</button>
        <button class="btn btn-sm btn-ghost" data-act="focus-tick" data-preset="good" data-distracted="heavy">走神 5 分钟</button>
        <button class="btn btn-sm btn-ghost" data-act="focus-pause">${s.state === 'paused' ? '继续' : '暂停'}</button>
        <button class="btn btn-sm btn-primary" data-act="focus-end">收工</button>
      </div>
      <div id="focus-feedback" class="tiny" style="color:var(--blue-700)"></div>
    </div>
  </div>`;
}

const taskTitle = (id) => S.kid.overview?.tasks?.find((t) => t.id === id)?.title || '这一项';

const QUICK_ASKS = [
  { icon: '✏️', tone: 'blue', text: '这道题不会做，帮我讲讲' },
  { icon: '🗓️', tone: 'gold', text: '帮我安排今晚的任务' },
  { icon: '🍃', tone: 'green', text: '我想歇一会儿，可以吗' },
  { icon: '⭐', tone: 'violet', text: '夸夸我今天的表现' }
];

function kidChat() {
  const name = S.kid.overview?.child?.name || '';
  const msgs = S.kid.chatView || [];
  const d = new Date();
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  const dateChip = `${week} ${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`;
  return `
  <div class="chat-page">
    <div class="mine-top"><h2>AI陪伴</h2><span class="mine-top-chip chat-online-chip"><i></i>小满在线</span></div>

    <div class="mine-hero chat-hero">
      <div class="chat-hero-text">
        <b>你好，${esc(name)}</b>
        <small>想聊什么，都可以说</small>
        <span class="chat-hero-wish">✦ 祝你今日顺遂舒心</span>
      </div>
      <img class="chat-hero-mascot" src="/mascot.png" alt="小满" />
    </div>

    <div class="mine-card">
      <div class="mine-card-hd"><h3>你可以这样问</h3><span class="mine-top-chip">${esc(dateChip)}</span></div>
      <div class="chat-try-list">
        ${QUICK_ASKS.map((a) => `
          <button class="chat-try-row" data-act="chat-quick" data-text="${esc(a.text)}">
            <span class="chat-try-ico ${a.tone}">${a.icon}</span>
            <span class="chat-try-text">${esc(a.text)}</span>
            <span class="chat-try-arrow">→</span>
          </button>`).join('')}
      </div>
    </div>

    <div class="chat-privacy">◉ 对话内容已开启隐私保护 ›</div>

    ${msgs.length ? `
    <div class="mine-card">
      <div class="mine-card-hd"><h3>和小满的对话</h3><span class="mine-top-chip">${msgs.length} 条</span></div>
      <div class="mine-body">
        <div class="chat" id="chat-list">${msgs.map((m) => msgHtml(m)).join('')}</div>
      </div>
    </div>` : ''}
  </div>

  <div class="chat-dock">
    ${!S.kid.tipClosed ? `
    <div class="chat-tip">
      <span>✦ 有难题？拍张照，小满一步步讲</span>
      <button class="chat-tip-x" data-act="chat-tip-close" aria-label="关闭">×</button>
    </div>` : ''}
    <div class="chat-caps">
      <button class="chat-cap" data-act="chat-photo">📷 拍照解题</button>
      <button class="chat-cap" data-act="chat-voice">🎤 语音提问</button>
      <button class="chat-cap" data-act="chat-quick" data-text="帮我安排今晚的任务">🗓️ 安排任务</button>
      <button class="chat-cap" data-act="chat-quick" data-text="夸夸我今天的表现">⭐ 夸夸我</button>
    </div>
    ${S.kid.plusOpen ? `
    <div class="chat-quick-pop">
      ${QUICK_ASKS.map((a) => `<button data-act="chat-quick" data-text="${esc(a.text)}">${a.icon} ${esc(a.text)}</button>`).join('')}
    </div>` : ''}
    <div class="chat-composer">
      <div class="composer-pill">
        <button class="composer-ico" data-act="chat-voice" aria-label="语音输入">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 10v4"/><path d="M8 7v10"/><path d="M12 4v16"/><path d="M16 7v10"/><path d="M20 10v4"/></svg>
        </button>
        <input class="input chat-text" id="chat-text" placeholder="对话内容已开启隐私保护" autocomplete="off" />
        <button class="composer-ico" data-act="chat-plus" aria-label="快捷提问">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8.5v7"/><path d="M8.5 12h7"/></svg>
        </button>
      </div>
      <button class="composer-cam" data-act="chat-photo" aria-label="拍照解题">
        📷<i>✦</i>
      </button>
    </div>
  </div>`;
}

function msgHtml(m) {
  const isX = m.role === 'xiaoman';
  return `
  <div class="msg ${isX ? '' : 'mine'}">
    ${isX ? '<img class="xm-mini" src="/mascot.png" alt="小满" />' : ''}
    <div>
      <div class="msg-body">${esc(m.text)}</div>
      <div class="msg-time">${hhmm(m.ts)}</div>
    </div>
  </div>`;
}

function kidRoom() {
  const r = S.kid.rewards || { coins: 0, focusedMinutes: 0, unlockMinutes: 25, unlocked: false, active: null, catalog: [] };
  const pct = Math.min(100, Math.round((r.focusedMinutes || 0) / (r.unlockMinutes || 25) * 100));
  const remain = Math.max(0, (r.unlockMinutes || 25) - (r.focusedMinutes || 0));
  return `
  <div class="kid-home">
    <div class="mine-top"><h2>商城</h2><span class="mine-top-chip">🪙 ${r.coins} 专注币</span></div>

    <div class="mine-hero shop-hero">
      <img class="mine-hero-avatar" src="/mascot.png" alt="小满" />
      <div class="mine-hero-info">
        <b>专注攒币</b>
        <small>今天专注 ${r.focusedMinutes}/${r.unlockMinutes} 分钟</small>
        <div class="mine-hero-bar"><i style="width:${pct}%"></i></div>
        <small class="mine-hero-hint">${r.unlocked ? '已解锁，可以兑换啦' : `再专注 ${remain} 分钟解锁兑换`}</small>
      </div>
    </div>

    ${r.active ? `
    <button class="mine-banner" data-act="reward-open">
      <span class="mine-banner-ico">🎁</span>
      <span class="mine-banner-text">
        <b>有一个${esc(r.active.kind === 'game' ? '小游戏' : '小动画')}在等你</b>
        <small>${esc(r.active.title)}</small>
      </span>
      <span class="mine-banner-btn">现在去看</span>
    </button>` : ''}

    <div class="mine-card">
      <div class="mine-card-hd"><h3>可兑换内容</h3><span class="mine-top-chip">完成后领取</span></div>
      <div class="stack" style="gap:10px">
        ${r.catalog.map((item) => `
          <div class="reward-item">
            <div class="reward-top">
              <span class="chip ${item.kind === 'game' ? 'green' : 'gold'}">${esc(item.badge)}</span>
              <span class="chip line">${item.durationSec} 秒</span>
              <span class="spacer"></span><span class="chip gold">${item.cost} 币</span>
            </div>
            <b class="small">${esc(item.title)}</b>
            <div class="tiny muted">${esc(item.summary)}</div>
            <button class="btn btn-sm ${item.affordable && item.available && r.unlocked ? 'btn-primary' : 'btn-ghost'}"
              data-act="reward-redeem" data-id="${item.id}"
              ${item.affordable && item.available && r.unlocked ? '' : 'disabled'}>
              ${!r.unlocked ? '专注满 25 分钟解锁' : r.active ? '先看完手上的奖励' : item.affordable ? '兑换' : '币不够'}
            </button>
          </div>`).join('')}
      </div>
    </div>
  </div>`;
}

function kidRulesCard() {
  const r = S.kid.rules || {};
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>时间约定</h3><span class="mine-top-chip">规则可见，可调整</span></div>
    <div class="mine-body">
      ${(r.rules || []).length ? (r.rules || []).map((rule) => `
        <div class="sentence"><b>${esc(rule.start || '—')} — ${esc(rule.end || '—')}</b>
          <span>单次最长 ${rule.maxSingleMinutes || 0} 分钟 · 休息 ${rule.breakMinutes || 0} 分钟 · ${esc(rule.sleepAt || '')} 睡觉</span></div>`).join('')
        : '<div class="notice">还没有写下来的时间约定。</div>'}
      <div class="notice">今天还能讲价 ${r.quota?.left ?? 0} 次。总量、睡觉时间、护眼、安全和隐私不在这张单子里。</div>
    </div>
  </div>`;
}

function kidNegoCard() {
  const r = S.kid.rules || {};
  const yes = (r.negotiable || []).filter((n) => n.negotiable);
  const no = (r.negotiable || []).filter((n) => !n.negotiable);
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>可以商量的事</h3><span class="mine-top-chip">点击调整</span></div>
    <div class="mine-body">
      ${yes.map((n) => `<button class="btn btn-ghost" style="justify-content:flex-start" data-act="nego-item" data-item="${esc(n.item)}">${esc(n.item)} · ${esc(n.level)}</button>`).join('')}
      <div class="divider"></div>
      <div class="tiny muted">这些不谈：${no.map((n) => esc(n.item)).join(' / ')}</div>
    </div>
  </div>`;
}

function kidFeedbackCard() {
  const objections = S.kid.objections || [];
  const notices = (S.kid.notifications || []).filter((n) => n.kind === 'objection.replied' || n.kind === 'task.commit');
  return `
  <div class="mine-card">
    <div class="mine-card-hd"><h3>协商结果反馈</h3><span class="mine-top-chip">${objections.length} 条</span></div>
    <div class="mine-body">
      ${objections.slice(0, 6).map((x) => `
        <div class="objection" style="padding:12px 13px">
          <div class="row"><b class="small">${esc(x.taskTitle)}</b><span class="spacer"></span><span class="chip line">${esc(x.status === 'pending' ? '等回复' : '已回复')}</span></div>
          <div class="tiny" style="margin-top:6px">${esc(x.childText)}</div>
        </div>`).join('') || '<div class="notice green">还没有商量过。想换顺序或做法，去任务卡按「我有话说」。</div>'}
      ${notices.length ? `<div class="divider"></div>${notices.map((n) => `<div class="sentence"><b>${esc(n.title)}</b><span>${esc(n.body)}</span></div>`).join('')}` : ''}
    </div>
  </div>`;
}

function kidMine() {
  const o = S.kid.overview;
  const c = o.child || {};
  const tasks = o.tasks || [];
  const done = tasks.filter((t) => t.status === 'done').length;
  const taskPct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const r = S.kid.rewards || {};
  const objections = S.kid.objections || [];
  const pendingNego = objections.filter((x) => x.status === 'pending').length;
  const rulesCount = (S.kid.rules?.rules || []).length;
  const devices = S.kid.roomDevices?.devices || [];
  const isPrivate = (S.kid.zone?.state || {}).zone === 'private';
  return `
  <div class="kid-mine">
    <div class="mine-top"><h2>我的</h2><span class="mine-top-chip">${esc(o.band?.label || '')}</span></div>

    <div class="mine-hero">
      <img class="mine-hero-avatar" src="/mascot.png" alt="小满" />
      <div class="mine-hero-info">
        <b>${esc(c.name || '小朋友')}</b>
        <small>ID：${esc(String(c.id || '—'))} · ${c.grade ? c.grade + ' 年级' : '未设置年级'}</small>
        <div class="mine-hero-bar"><i style="width:${taskPct}%"></i></div>
        <small class="mine-hero-hint">今日任务已完成 ${taskPct}%，继续加油</small>
      </div>
    </div>

    <button class="mine-banner" data-act="privacy-toggle">
      <span class="mine-banner-ico">🛡️</span>
      <span class="mine-banner-text">
        <b>${isPrivate ? '私人时间进行中' : '隐私保护中心'}</b>
        <small>${isPrivate ? '摄像头已合上、麦克风已断电，点一下结束私人时间' : '一键进入私人区：镜头挡片合上、麦克风断电'}</small>
      </span>
      <span class="mine-banner-btn">${isPrivate ? '退出去' : '去开启'}</span>
    </button>

    <div class="mine-card">
      <div class="mine-card-hd"><h3>我的数据</h3></div>
      <div class="mine-stats">
        ${[
          { ico: '🪙', tone: 'gold', v: r.coins ?? 0, u: '枚', l: '专注币' },
          { ico: '⏱️', tone: 'blue', v: r.focusedMinutes ?? 0, u: '分', l: '今日专注' },
          { ico: '✅', tone: 'green', v: `${done}/${tasks.length}`, u: '', l: '今日任务' },
          { ico: '📨', tone: 'violet', v: objections.length, u: '条', l: '协商记录' }
        ].map((s) => `
          <div class="mine-stat">
            <span class="mine-stat-ico ${s.tone}">${s.ico}</span>
            <b>${esc(String(s.v))}<small>${s.u}</small></b>
            <span>${s.l}</span>
          </div>`).join('')}
      </div>
    </div>

    <div class="mine-card">
      <div class="mine-card-hd"><h3>我的服务</h3></div>
      <div class="mine-services">
        ${[
          { view: 'rules', ico: '📘', tone: 'blue', l: '家庭规则', badge: rulesCount || '' },
          { view: 'nego', ico: '🗣️', tone: 'gold', l: '可协商事项' },
          { view: 'feedback', ico: '📨', tone: 'green', l: '协商反馈', badge: pendingNego || '' },
          { view: 'devices', ico: '🏠', tone: 'violet', l: '设备操控', badge: devices.length || '' },
          { tab: 'shop', ico: '🎁', tone: 'gold', l: '商城兑换' },
          { tab: 'chat', ico: '💬', tone: 'blue', l: 'AI陪伴' }
        ].map((s) => `
          <button class="mine-service" data-act="${s.tab ? 'tab' : 'kid-nav'}" data-${s.tab ? 'tab' : 'view'}="${s.tab || s.view}">
            <span class="mine-service-ico ${s.tone}">${s.ico}${s.badge ? `<i class="mine-badge">${s.badge}</i>` : ''}</span>
            <span class="mine-service-label">${s.l}</span>
          </button>`).join('')}
      </div>
    </div>

    <div class="mine-list">
      <div class="mine-row static"><span class="mine-row-ico">ℹ️</span><b>当前版本</b><span class="mine-row-val">V3.0</span></div>
      <button class="mine-row danger" data-act="logout"><span class="mine-row-ico">⏻</span><b>退出登录</b><span class="mine-row-arrow">›</span></button>
    </div>
  </div>`;
}

let rewardTimer = null;
let rewardSession = null;

function renderRewardModal() {
  if (!rewardSession) return;
  const a = rewardSession.active;
  const reward = a.reward;
  if (reward.kind === 'animation') {
    const scenes = reward.scenes || [];
    const s = scenes[Math.min(rewardSession.step, scenes.length - 1)] || {};
    openModal({
      title: esc(reward.title),
      sub: `小动漫 · ${rewardSession.done ? '看完了' : '正在播放'}`,
      body: `
        <div class="reward-scene">
          <div class="reward-icon">${esc(s.icon || '✦')}</div>
          <b>${esc(s.title || '')}</b>
          <p>${esc(s.body || '')}</p>
        </div>
        <div class="reward-dots">${scenes.map((_, i) => `<i class="${i <= rewardSession.step ? 'on' : ''}"></i>`).join('')}</div>`,
      footer: `<button class="btn btn-primary" data-act="reward-finish" ${rewardSession.done ? '' : 'disabled'}>${rewardSession.done ? '看完了，收下' : '看完才能收下'}</button>
               <button class="btn btn-ghost" data-act="reward-close">先关掉</button>`
    });
  } else {
    const rounds = reward.rounds || [];
    const round = rounds[rewardSession.step];
    openModal({
      title: esc(reward.title),
      sub: `励志小游戏 · 第 ${Math.min(rewardSession.step + 1, rounds.length)}/${rounds.length} 阶`,
      body: `
        <div class="reward-game">
          <b>${esc(round?.prompt || '你已经通关啦')}</b>
          <div class="reward-options">
            ${(round?.options || []).map((o, i) => `<button class="btn btn-soft" data-act="reward-option" data-index="${i}">${esc(o)}</button>`).join('')}
          </div>
          <div class="tiny" style="color:var(--green);margin-top:10px">${esc(rewardSession.cheer || '')}</div>
        </div>`,
      footer: `<button class="btn btn-primary" data-act="reward-finish" ${rewardSession.done ? '' : 'disabled'}>${rewardSession.done ? '收下这次进步' : '走完五阶才能收下'}</button>
               <button class="btn btn-ghost" data-act="reward-close">先关掉</button>`
    });
  }
}

function openRewardPlayer(active) {
  if (!active) return;
  clearInterval(rewardTimer);
  rewardSession = { active, step: 0, done: false, cheer: '' };
  renderRewardModal();
  if (active.kind === 'animation') {
    const total = (active.reward.scenes || []).length;
    rewardTimer = setInterval(() => {
      if (!rewardSession) return;
      rewardSession.step += 1;
      if (rewardSession.step >= total) {
        rewardSession.step = Math.max(0, total - 1);
        rewardSession.done = true;
        clearInterval(rewardTimer);
        rewardTimer = null;
      }
      renderRewardModal();
    }, 4000);
  }
}

function closeRewardPlayer() {
  clearInterval(rewardTimer);
  rewardTimer = null;
  rewardSession = null;
  closeModal();
}

function kidDevicesCard() {
  const z = S.kid.zone || {};
  const st = z.state || {};
  const sig = S.kid.signals;
  const isPrivate = st.zone === 'private';
  return `
      <div class="mine-card">
        <div class="mine-card-hd"><h3>智能操控</h3>
          <span class="zone-badge" style="background:${zoneColor(st.zone)}">${esc(zoneLabel(st.zone))}</span>
        </div>
        <div class="mine-body">
          <div class="device-grid">
            ${(S.kid.roomDevices?.devices || []).map((dv) => `
              <button class="device-tile ${dv.on ? 'on' : ''}" data-act="device-toggle" data-id="${dv.id}">
                <span class="d-ico">${dv.icon}</span>
                <b>${esc(dv.name)}</b>
                <small>${esc(dv.on ? dv.onText : dv.offText)}</small>
              </button>`).join('')}
          </div>
          <button class="btn ${isPrivate ? 'btn-ghost' : 'btn-primary'}" data-act="privacy-toggle">
            ${isPrivate ? '结束私人时间' : '按下隐私键（立刻进私人区）'}
          </button>
        </div>
      </div>

      <div class="mine-card">
        <div class="mine-card-hd"><h3>信号模拟测试</h3><span class="mine-top-chip">验证区域判定</span></div>
        <div class="mine-body">
          <div class="sim-grid">
            <div class="sim-field"><label>位置</label>
              <select class="select" data-sig="position">
                <option value="desk" ${sig.position === 'desk' ? 'selected' : ''}>在书桌前</option>
                <option value="away" ${sig.position === 'away' ? 'selected' : ''}>离开座位</option>
              </select></div>
            <div class="sim-field"><label>姿态</label>
              <select class="select" data-sig="posture">
                <option value="upright" ${sig.posture === 'upright' ? 'selected' : ''}>伏案</option>
                <option value="lying" ${sig.posture === 'lying' ? 'selected' : ''}>躺着靠着</option>
              </select></div>
            <div class="sim-field"><label>笔迹</label>
              <select class="select" data-sig="ink">
                <option value="true" ${sig.ink === 'true' ? 'selected' : ''}>连续书写</option>
                <option value="false" ${sig.ink === 'false' ? 'selected' : ''}>没有笔迹</option>
              </select></div>
            <div class="sim-field"><label>屏幕</label>
              <select class="select" data-sig="screen">
                <option value="study" ${sig.screen === 'study' ? 'selected' : ''}>学习</option>
                <option value="entertainment" ${sig.screen === 'entertainment' ? 'selected' : ''}>娱乐</option>
                <option value="off" ${sig.screen === 'off' ? 'selected' : ''}>没开</option>
              </select></div>
            <div class="sim-field"><label>声音</label>
              <select class="select" data-sig="sound">
                <option value="environment" ${sig.sound === 'environment' ? 'selected' : ''}>环境音</option>
                <option value="voice" ${sig.sound === 'voice' ? 'selected' : ''}>人声</option>
                <option value="quiet" ${sig.sound === 'quiet' ? 'selected' : ''}>安静</option>
              </select></div>
            <div class="sim-field"><label>计划</label>
              <select class="select" data-sig="plan">
                <option value="true" ${sig.plan === 'true' ? 'selected' : ''}>在任务时间段内</option>
                <option value="false" ${sig.plan === 'false' ? 'selected' : ''}>不在时间段</option>
              </select></div>
            <div class="sim-field"><label>其他情境</label>
              <select class="select" data-sig="activity">
                <option value="" ${!sig.activity ? 'selected' : ''}>无</option>
                <option value="journal" ${sig.activity === 'journal' ? 'selected' : ''}>写日记/画画</option>
                <option value="call" ${sig.activity === 'call' ? 'selected' : ''}>同学来/视频通话</option>
                <option value="cry" ${sig.activity === 'cry' ? 'selected' : ''}>情绪激动/哭了</option>
              </select></div>
          </div>
          <div class="row" style="margin-top:12px">
            <button class="btn btn-primary btn-sm" data-act="zone-sim">提交一次信号</button>
          </div>
        </div>
      </div>`;
}

const zoneLabel = (z) => ({ study: '学习区', life: '生活区', private: '私人区', autonomous: '自主活动' }[z] || '生活区');
const zoneColor = (z) => ({ study: '#1B4FD8', life: '#9AA6BE', private: '#4B5568', autonomous: '#7C8AA5' }[z] || '#9AA6BE');

function gateList(zone) {
  const study = zone === 'study';
  return [
    { label: '镜头挡片', detail: '舵机推动，合上即物理拍不到，软件绕不过去', ok: study, state: study ? '开启' : '合上', physical: true },
    { label: '麦克风继电器', detail: '独立供电，非学习区直接断电，云端也叫不醒', ok: study, state: study ? '通电' : '断电', physical: true },
    { label: '数据不落地', detail: '非学习区采集的一切不写盘、不入库、不上传', ok: study, state: study ? '结构化落库' : '不写盘', physical: false },
    { label: '机械臂', detail: '收回站立姿势，给孩子一个“它闭眼了”的动作', ok: study, state: study ? '可用' : '归位', physical: true }
  ];
}

/* ============================================================
   家长端
   ============================================================ */
async function loadParent(childId) {
  if (!S.parent.childId && !childId) {
    const c = await api('/api/parent/children');
    S.parent.children = c.children;
    S.parent.childId = childId || c.children[0]?.id;
  }
  if (childId) S.parent.childId = childId;
  const cid = S.parent.childId;
  if (!cid) {
    /* 新注册家长还没有孩子：给一个可渲染的空态，引导去「我的 → 添加孩子」 */
    const [subscription, templates] = await Promise.all([
      api('/api/parent/subscription').catch(() => ({ subscription: null })),
      api('/api/parent/homework/templates')
    ]);
    S.parent.overview = {
      child: null, date: new Date().toISOString().slice(0, 10), four: [], devices: [], rules: [],
      pendingObjections: [], sentences: [], corrections: [],
      timeline: [], zones: { totals: { study: 0, life: 0, private: 0, autonomous: 0 } },
      posture: {}, homeworkLive: null, focusCurve: [], children: S.parent.children
    };
    S.parent.objections = { objections: [], quota: null };
    S.parent.notifications = [];
    S.parent.boundary = null;
    S.parent.subscription = subscription;
    S.parent.templates = templates.templates;
    S.parent.corrections = [];
    return;
  }
  const [overview, objections, notifications, boundary, subscription, templates, roomDevices, feedbackDevices] = await Promise.all([
    api(`/api/parent/overview?child_id=${cid}`),
    api(`/api/parent/objections?child_id=${cid}`),
    api(`/api/parent/notifications?child_id=${cid}`),
    api(`/api/parent/boundary?child_id=${cid}`),
    api(`/api/parent/subscription?child_id=${cid}`),
    api('/api/parent/homework/templates'),
    api(`/api/parent/room-devices?child_id=${cid}`),
    api('/api/parent/feedback-devices')
  ]);
  S.parent.feedbackDevices = feedbackDevices.devices || [];
  S.parent.overview = overview;
  S.parent.objections = objections;
  S.parent.notifications = notifications.notifications;
  S.parent.boundary = boundary;
  S.parent.subscription = subscription;
  S.parent.templates = templates.templates;
  S.parent.corrections = overview.corrections || [];
  S.parent.children = overview.children || S.parent.children;
  S.parent.roomDevices = roomDevices.devices;
}

function renderParent(tab) {
  if (!S.parent.overview) return '<div class="card"><div class="card-bd muted">正在加载…</div></div>';
  if (S.parent.sub && PARENT_SUBS[S.parent.sub]) {
    const bodies = {
      zone: cardZone,
      talk: cardTalk,
      correct: cardCorrect,
      nego: () => cardNegoQuick() + parentNego(),
      timeline: cardTimeline,
      rules: parentRules,
      history: parentNegoHistory,
      subscription: parentSubscription
    };
    const body = (bodies[S.parent.sub] || (() => ''))();
    return parentSubHead(S.parent.sub) + `<div class="kid-page">${body}</div>`;
  }
  if (tab === 'study') return `<div class="kid-page">${parentHomework()}</div>`;
  if (tab === 'device') return `<div class="kid-page">${parentDevice()}</div>`;
  if (tab === 'mine') return parentMine();
  return parentHome();
}

const PARENT_SUBS = {
  zone: { title: '学习区详情', tab: 'today', ico: '🌱', sub: '坐姿与专注曲线' },
  talk: { title: '亲子沟通建议', tab: 'today', ico: '💬', sub: '今天可以这样说' },
  correct: { title: 'AI 批改', tab: 'today', ico: '✅', sub: '自动批改，只讲错在哪' },
  nego: { title: '协商事项', tab: 'today', ico: '🗣️', sub: '孩子的想法，等你回应' },
  timeline: { title: '今日时间分布', tab: 'today', ico: '🕐', sub: '只看色块，不看内容' },
  rules: { title: '家庭约定', tab: 'mine', ico: '📘', sub: '写下来的约定，设备端生效' },
  history: { title: '历史协商记录', tab: 'mine', ico: '📨', sub: '每一次商量都有回应' },
  subscription: { title: '订阅与账号', tab: 'mine', ico: '💳', sub: '套餐、续费与退款' }
};

function parentSubBadge(key) {
  const o = S.parent.overview || {};
  const d = S.parent.objections || { objections: [] };
  if (key === 'zone') return `坐姿 ${o.posture?.rate ?? 0}%`;
  if (key === 'talk') return `${(o.sentences || []).length} 条建议`;
  if (key === 'correct') return `${(o.corrections || []).length} 次批改`;
  if (key === 'nego') {
    const n = d.objections.filter((x) => x.status === 'pending').length;
    return n ? `${n} 件待回复` : '暂无待回复';
  }
  if (key === 'timeline') return `学习 ${o.zones?.totals?.study || 0} 分钟`;
  if (key === 'rules') {
    const rule = o.rules?.[0];
    return rule ? (rule.enabled ? '已启用' : '已撤销') : '暂无规则';
  }
  if (key === 'history') return `${d.objections.filter((x) => x.status !== 'pending').length} 条记录`;
  if (key === 'subscription') {
    const sub = S.parent.subscription?.subscription || {};
    return sub.status === 'active' ? '订阅生效中' : '未订阅';
  }
  return '';
}

function parentSubHead(key) {
  const sub = PARENT_SUBS[key] || { title: '', tab: 'today', ico: '✦', sub: '' };
  return `
  <div class="kid-sub-wrap">
    <div class="kid-sub-head">
      <button class="kid-back" data-act="parent-back" aria-label="返回">←</button>
      <span class="kid-sub-crumb">${sub.tab === 'today' ? '首页' : '我的'} · ${esc(sub.title)}</span>
    </div>
    <div class="mine-hero sub-hero">
      <span class="sub-hero-ico">${sub.ico}</span>
      <div class="mine-hero-info">
        <b>${esc(sub.title)}</b>
        <small>${esc(sub.sub)}</small>
      </div>
      <span class="sub-hero-badge">${esc(parentSubBadge(key))}</span>
    </div>
  </div>`;
}

function parentMobileHeader() {
  const o = S.parent.overview || {};
  const children = S.parent.children || [];
  const multi = children.length > 1;
  const avatar = multi
    ? `<button class="m-avatar as-btn" data-act="child-picker" title="选择要查看的孩子" aria-label="切换孩子">明<span class="m-avatar-swap">⇄</span></button>`
    : `<div class="m-avatar">明</div>`;
  return `
  <header class="mobile-header">
    ${avatar}
    <div class="m-headtext">
      <div class="m-title">明窗 · 家长端</div>
      <div class="m-sub">${esc(o.child?.name || '')}${o.child?.grade ? ` · ${o.child.grade} 年级` : ''}${multi ? ' · 点头像切换' : ''}</div>
    </div>
  </header>`;
}

function parentHome() {
  const o = S.parent.overview;
  const d = S.parent.objections || { objections: [] };
  const pending = d.objections.filter((x) => x.status === 'pending').length;
  const s = o.homeworkLive?.summary || {};
  const services = [
    { view: 'zone', ico: '🌱', tone: 'green', l: '学习区详情' },
    { view: 'talk', ico: '💬', tone: 'gold', l: '沟通建议' },
    { view: 'rules', ico: '📘', tone: 'blue', l: '家庭约定' },
    { view: 'correct', ico: '✅', tone: 'blue', l: 'AI 批改', badge: (o.corrections || []).length || '' },
    { view: 'nego', ico: '🗣️', tone: 'gold', l: '协商事项', badge: pending || '' },
    { view: 'timeline', ico: '🕐', tone: 'violet', l: '时间分布' }
  ];
  return `
  <div class="kid-home">
    <div class="fun-hero parent-hero">
      <span class="fun-blob b1"></span><span class="fun-blob b2"></span><span class="fun-blob b3"></span>
      <div class="fun-hero-top"><span class="fun-smile">🌿</span><h2>HI，${esc(o.child?.name || '')}家长</h2></div>
      <div class="fun-hero-sub">今天${s.total ? `完成了 ${s.done || 0}/${s.total} 项作业，` : '还没有安排作业，'}专注 ${s.focusedMinutes || 0} 分钟，进展都在这里。</div>
    </div>

    ${!o.child ? `
    <button class="mine-banner" data-act="tab" data-tab="mine">
      <span class="mine-banner-ico">➕</span>
      <span class="mine-banner-text">
        <b>先添加孩子，再开始使用</b>
        <small>去「我的」页创建孩子的账号，孩子用这个账号登录孩子端</small>
      </span>
      <span class="mine-banner-btn">去添加</span>
    </button>` : ''}

    ${cardOverview()}

    ${cardHomeworkLive()}

    ${pending ? `
    <button class="mine-banner" data-act="parent-nav" data-view="nego">
      <span class="mine-banner-ico">🗣️</span>
      <span class="mine-banner-text">
        <b>${pending} 件待协商</b>
        <small>孩子想跟你商量任务安排，点进去回应一下</small>
      </span>
      <span class="mine-banner-btn">去处理</span>
    </button>` : ''}

    <div class="mine-card">
      <div class="mine-card-hd"><h3>今天看什么</h3></div>
      <div class="mine-services">
        ${services.map((sv) => `
          <button class="mine-service" data-act="parent-nav" data-view="${sv.view}">
            <span class="mine-service-ico ${sv.tone}">${sv.ico}${sv.badge ? `<i class="mine-badge">${sv.badge}</i>` : ''}</span>
            <span class="mine-service-label">${sv.l}</span>
          </button>`).join('')}
      </div>
    </div>
  </div>`;
}

function parentMine() {
  const o = S.parent.overview || {};
  const d = S.parent.objections || { objections: [] };
  const history = d.objections.filter((x) => x.status !== 'pending').length;
  const rule = o.rules?.[0];
  const sub = S.parent.subscription?.subscription || {};
  const rows = [
    { view: 'rules', ico: '📘', l: '家庭约定', val: rule ? (rule.enabled ? '启用中' : '已撤销') : '未设置' },
    { view: 'history', ico: '📨', l: '协商记录', val: `${history} 条` },
    { view: 'subscription', ico: '💳', l: '订阅与账号', val: sub.status === 'active' ? '订阅生效中' : '未订阅' }
  ];
  return `
  <div class="kid-mine">
    <div class="mine-top"><h2>我的</h2></div>

    <div class="pm-profile">
      <span class="p-avatar">${esc((S.user.name || '家')[0])}</span>
      <div class="pm-profile-info">
        <b>${esc(S.user.name || '家长')}</b>
        <small>孩子：${esc(o.child?.name || '—')} · ${o.child?.grade ? `${o.child.grade} 年级` : '未设置年级'}</small>
      </div>
      <span class="pm-sub-chip">${sub.status === 'active' ? '订阅生效中' : '未订阅'}</span>
    </div>

    <div class="mine-list">
      <button class="mine-row" data-act="child-add">
        <span class="mine-row-ico">➕</span><b>添加孩子</b>
        <span class="mine-row-val">创建孩子账号</span><span class="mine-row-arrow">›</span>
      </button>
      ${rows.map((r) => `
        <button class="mine-row" data-act="parent-nav" data-view="${r.view}">
          <span class="mine-row-ico">${r.ico}</span><b>${r.l}</b>
          <span class="mine-row-val">${r.val}</span><span class="mine-row-arrow">›</span>
        </button>`).join('')}
    </div>

    <div class="mine-list">
      <div class="mine-row static"><span class="mine-row-ico">ℹ️</span><b>当前版本</b><span class="mine-row-val">V3.0</span></div>
      <button class="mine-row danger" data-act="logout"><span class="mine-row-ico">⏻</span><b>退出登录</b><span class="mine-row-arrow">›</span></button>
    </div>
  </div>`;
}

function cardOverview() {
  const o = S.parent.overview;
  const icons = ['📝', '🧘', '⏱️', '✦'];
  return `
  <div class="ov-card">
    <div class="ov-hd"><b>今日概览</b><span class="ov-date">${esc(o.date)}</span></div>
    <div class="ov-grid">
      ${(o.four || []).map((f, i) => `
        <div class="ov-item">
          <span class="ov-ico">${icons[i % icons.length]}</span>
          <div class="ov-txt"><b>${esc(f.value)}</b><small>${esc(f.label)}</small></div>
        </div>`).join('')}
    </div>
  </div>`;
}

function cardHomeworkLive() {
  const o = S.parent.overview;
  return `
  <div class="card">
    <div class="card-hd"><h3>作业进展</h3><span class="chip green">系统实时同步</span></div>
    <div class="card-bd stack">
      ${(() => {
        const h = o.homeworkLive;
        if (!h) return '<div class="muted small">正在汇总…</div>';
        const s = h.summary || {};
        return `
        <div class="row wrap" style="gap:6px">
          <span class="chip">${s.done || 0}/${s.total || 0} 项完成</span>
          <span class="chip line">${s.doing || 0} 项进行中</span>
          <span class="chip gold">专注 ${s.focusedMinutes || 0} 分钟</span>
        </div>
        <div class="stack" style="gap:6px">
          ${(h.items || []).slice(0, 4).map((t) => `
            <div class="sentence"><b>${esc(t.subject || '作业')}</b><span>${esc(t.title)} · ${esc(t.statusLabel)} · 专注 ${t.focusedMinutes || 0} 分钟</span></div>
          `).join('')}
        </div>`;
      })()}
      <button class="btn btn-sm btn-soft" data-act="tab" data-tab="study">去录入或批改</button>
    </div>
  </div>`;
}

function cardZone() {
  const o = S.parent.overview;
  const curve = o.focusCurve || [];
  const maxCurve = Math.max(1, ...curve.map((c) => c.minutes || 0));
  return `
  <div class="card">
    <div class="card-hd"><h3>学习区详情</h3></div>
    <div class="card-bd stack" style="gap:10px">
      <div class="sentence"><b>坐姿达标率</b><span>${o.posture?.rate ?? 0}% · 采样 ${o.posture?.samples ?? 0} 次</span></div>
      <div class="focus-curve">
        ${curve.length ? curve.map((c) => `<i style="height:${Math.max(8, Math.round((c.minutes || 0) / maxCurve * 100))}%" title="${hhmm(c.ts)} · ${c.minutes} 分钟"></i>`).join('') : '<span class="tiny muted">今天还没有专注段。</span>'}
      </div>
    </div>
  </div>`;
}

function cardTalk() {
  const o = S.parent.overview;
  return `
  <div class="card">
    <div class="card-hd"><h3>亲子沟通建议</h3><span class="chip green">可直接参考</span></div>
    <div class="card-bd stack">
      ${o.sentences.map((s, i) => `<div class="sentence"><b>${i + 1}</b><span>${esc(s)}</span></div>`).join('')}
    </div>
  </div>`;
}

function cardCorrect() {
  const o = S.parent.overview;
  return `
  <div class="card">
    <div class="card-hd"><h3>AI 批改</h3><span class="chip ${(o.corrections || []).length ? 'gold' : 'green'}">${(o.corrections || []).length} 次</span></div>
    <div class="card-bd stack">
      ${(o.corrections || []).slice(0, 2).map((c) => `
        <div class="objection" style="padding:12px 13px">
          <div class="row"><b class="small">${esc(c.taskTitle)}</b><span class="spacer"></span><span class="chip line">${hhmm(c.ts)}</span></div>
          <div class="tiny muted" style="margin-top:5px">${esc(c.summary)}</div>
          ${c.items.filter((i) => !i.correct).slice(0, 2).map((i) => `<div class="sentence" style="margin-top:6px"><b>!</b><span>${esc(i.title)}：${esc(i.wrongStep)}</span></div>`).join('')}
        </div>`).join('')}
      <button class="btn btn-sm btn-soft" data-act="tab" data-tab="study">去批改作业</button>
    </div>
  </div>`;
}

function cardNegoQuick() {
  const o = S.parent.overview;
  const pending = o.pendingObjections || [];
  return `
  <div class="card">
    <div class="card-hd"><h3>待处理协商事项</h3><span class="chip ${pending.length ? 'gold' : 'green'}">${pending.length} 件</span></div>
    <div class="card-bd stack">
      ${pending.length ? pending.map((p) => `
        <div class="objection" style="padding:12px 13px">
          <div class="small"><b>${esc(p.title || '一项任务')}</b></div>
          <div class="tiny muted" style="margin-top:4px">${esc(p.wording || p.note || '孩子想跟你换个顺序或做法')}</div>
          <div class="reply-actions" style="margin-top:10px">
            <button class="btn btn-sm btn-primary" data-act="reply" data-id="${p.id}" data-action="approve">好，调一下</button>
            <button class="btn btn-sm btn-ghost" data-act="reply" data-id="${p.id}" data-action="keep">先按原样</button>
            <button class="btn btn-sm btn-soft" data-act="reply" data-id="${p.id}" data-action="compromise">各让一点</button>
          </div>
        </div>`).join('') : '<div class="notice green">今天没有要商量的，照计划走就好。</div>'}
    </div>
  </div>`;
}

function cardTimeline() {
  const o = S.parent.overview;
  return `
  <div class="card">
    <div class="card-hd"><h3>今日时间分布</h3><span class="chip line">仅色块，不含内容</span></div>
    <div class="card-bd">
      <div class="timeline-bar">
        ${o.timeline.filter((s) => s.minutes > 0).map((s) => `<div class="seg ${s.zone}" style="flex:${s.minutes};background:${s.color}" title="${s.label} · ${s.minutes} 分钟"></div>`).join('')}
      </div>
      <div class="tl-legend" style="margin-top:10px">
        <span><i style="background:#1B4FD8"></i>学习 ${o.zones.totals.study} 分钟</span>
        <span><i style="background:#9AA6BE"></i>自由 ${o.zones.totals.life} 分钟</span>
        <span><i style="background:#4B5568"></i>私人 ${o.zones.totals.private} 分钟</span>
        <span><i style="background:#7C8AA5"></i>自主活动 ${o.zones.totals.autonomous || 0} 分钟</span>
      </div>
    </div>
  </div>`;
}

function parentNego() {
  const d = S.parent.objections;
  const pending = d.objections.filter((x) => x.status === 'pending');
  return `
  <div class="card">
    <div class="card-hd"><h3>待协商事项</h3><span class="chip ${pending.length ? 'gold' : 'green'}">${pending.length} 件</span>
      <div class="right"><span class="tiny muted">今日额度 ${d.quota?.used || 0}/${d.quota?.limit || 3}</span></div>
    </div>
    <div class="card-bd stack">
      ${pending.length ? pending.map((o) => `
        <div class="objection pending">
          <div class="row"><span class="chip">${esc(o.subject)}</span><b class="small">${esc(o.title)}</b>
            <span class="spacer"></span><span class="chip line">${esc(o.reasonLabel)}</span></div>
          <div class="obj-quote">${esc(o.wording)}</div>
          <div class="tiny muted">系统不当裁判：家长的条目进任务池，孩子的排序定执行顺序，两边叠加，谁都不会觉得自己的输入被抹掉。</div>
          <div class="reply-actions">
            <button class="btn btn-sm btn-primary" data-act="reply" data-id="${o.id}" data-action="approve">好，调一下</button>
            <button class="btn btn-sm btn-ghost" data-act="reply" data-id="${o.id}" data-action="keep">先按原样</button>
            <button class="btn btn-sm btn-soft" data-act="reply" data-id="${o.id}" data-action="compromise">各让一点</button>
          </div>
        </div>`).join('') : '<div class="notice green">没有待回复的。孩子今天没提异议，或者已经处理完了。</div>'}
    </div>
  </div>`;
}

function parentNegoHistory() {
  const d = S.parent.objections;
  const done = d.objections.filter((x) => x.status !== 'pending');
  return `
  <div class="card">
    <div class="card-hd"><h3>历史协商记录</h3></div>
    <div class="card-bd">
      <table class="table">
        <thead><tr><th>任务</th><th>理由</th><th>结果</th><th>时间</th></tr></thead>
        <tbody>
          ${done.length ? done.map((o) => `
            <tr><td>${esc(o.title)}</td><td>${esc(o.reasonLabel)}</td>
              <td><span class="chip ${o.status === 'kept' ? 'line' : 'green'}">${({ approved: '同意调', kept: '维持原样', compromise: '折中' })[o.status] || o.status}</span></td>
              <td class="tiny muted">${hhmm(o.resolved_at)}</td></tr>`).join('')
            : '<tr><td colspan="4" class="muted small">还没有处理记录。</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>`;
}

function parentHomework() {
  const p = S.parent.parse;
  return `
  <div class="grid g-2">
    <div class="card">
      <div class="card-hd"><h3>作业录入</h3><span class="chip line">约 30 秒完成</span></div>
      <div class="card-bd">
        <textarea class="textarea" id="hw-text" placeholder="比如：语文抄词两页、数学口算一页、英语读课文三遍">${esc(S.parent.hwText || '')}</textarea>
        <div class="chip-row">
          ${(S.parent.templates || []).map((t) => `<button class="chip-btn" data-act="hw-template" data-mode="template" data-text="${esc(t.text)}">${esc(t.label)}</button>`).join('')}
          <button class="chip-btn" data-act="hw-voice">语音一句话</button>
          <button class="chip-btn" data-act="hw-photo">拍照录入</button>
        </div>
        <div class="row" style="margin-top:12px;gap:8px">
          <button class="btn btn-primary btn-sm" data-act="hw-parse">拆成任务卡</button>
          ${p ? `<button class="btn btn-sm btn-ghost" data-act="hw-commit">确认录入（${p.tasks.length} 项 / ${p.totalMinutes} 分钟）</button>` : ''}
        </div>
      </div>
    </div>

    ${p ? `
    <div class="card">
      <div class="card-hd"><h3>任务解析结果</h3>
        <div class="right"><span class="chip">${p.totalMinutes} 分钟</span><span class="chip gold">留白 ${p.freeMinutes} 分钟</span></div>
      </div>
      <div class="card-bd">
          <div class="stack">
            ${p.tasks.map((t) => `
              <div class="task" style="grid-template-columns:4px 1fr auto">
                <div class="t-bar ${esc(t.subject)}"></div>
                <div>
                  <div class="t-title">${esc(t.title)}</div>
                  <div class="t-meta"><span>${esc(t.subject)}</span><span>约 ${t.estMinutes} 分钟</span>
                    ${t.kpName ? `<span class="chip line">${esc(t.kpName)}</span>` : ''}
                    <span class="chip ${t.confidence > .8 ? 'green' : 'gold'}">识别 ${Math.round(t.confidence * 100)}%</span></div>
                </div>
                <div class="tiny muted">${esc(t.matchedBy)}</div>
              </div>`).join('')}
          </div>
          <div class="notice" style="margin-top:12px">${esc(p.note)}</div>
          ${p.tasks.some((t) => t.segments) ? '<div class="notice warn" style="margin-top:8px">有一项超过了本学段的单次时长，已经拆成几段。低年级的粒度是“写三行”，不是“写一页”。</div>' : ''}
      </div>
    </div>
    ` : ''}

    <div class="card" style="grid-column:1/-1">
      <div class="card-hd"><h3>AI 批改</h3></div>
      <div class="card-bd">
        <textarea class="textarea" id="correct-text" placeholder="把孩子写好的答案贴进来，或拍照在本机转成文字">${esc(S.parent.correctText || '')}</textarea>
        <div class="chip-row">
          <button class="chip-btn" data-act="hw-correct-voice">语音读答案</button>
          <button class="chip-btn" data-act="hw-correct-photo">拍照读答案</button>
        </div>
        <div class="row" style="margin-top:12px;gap:8px">
          <button class="btn btn-primary btn-sm" data-act="hw-correct">自动批改</button>
        </div>
        <div class="stack" style="margin-top:12px">
          ${(S.parent.corrections || []).slice(0, 3).map((c) => `
            <div class="objection" style="padding:12px 13px">
              <div class="row"><b class="small">${esc(c.taskTitle)}</b><span class="spacer"></span><span class="chip line">${hhmm(c.ts)}</span></div>
              <div class="tiny muted" style="margin-top:5px">${esc(c.summary)}</div>
              ${c.items.filter((i) => !i.correct).slice(0, 2).map((i) => `
                <div class="sentence" style="margin-top:6px"><b>!</b><span>${esc(i.title)}：${esc(i.wrongStep)}</span></div>
              `).join('')}
            </div>`).join('')}
        </div>
      </div>
    </div>
  </div>`;
}

const ROOM_ON_OFF = {
  lamp: ['已点亮', '已熄灭'],
  arm: ['工作中', '已归位'],
  chair: ['坐正支撑', '放松模式'],
  desk: ['升高', '降低'],
  cover: ['已打开', '已合上'],
  mic: ['供电中', '已断电'],
  led: ['常亮', '熄灭']
};

function parentDevice() {
  const o = S.parent.overview || {};
  const devices = o.devices || [];
  const online = devices.filter((d) => d.status === 'online').length;
  const roomDevices = S.parent.roomDevices || [];
  return `
  <div class="kid-page">
    <div class="dev-page-head">
      <h2>设备</h2>
      <span class="dev-count">已连接 ${online} / ${devices.length} 台设备</span>
    </div>

    <div class="dev-hero">
      <div class="dev-hero-text">
        <b>设备管理</b>
        <small>查看、管理和设置孩子的学习设备</small>
      </div>
    </div>

    ${devices.length ? devices.map((d, i) => parentDeviceCard(d, i)).join('')
      : '<div class="notice">还没有绑定设备。绑定后可以在这里管理固件、监护授权和成员。</div>'}

    <div class="mine-card" style="margin-top:14px">
      <div class="mine-card-hd"><h3>房间部件</h3><span class="chip">只读 · 由孩子端控制</span></div>
      <div class="mine-body">
        ${roomDevices.length ? `
          <div class="device-grid">
            ${roomDevices.map((dv) => {
              const [onText, offText] = ROOM_ON_OFF[dv.kind] || ['开启', '关闭'];
              return `
              <div class="device-tile ${dv.on ? 'on' : ''}">
                <span class="d-ico">${dv.icon}</span>
                <b>${esc(dv.name)}</b>
                <small>${esc(dv.on ? onText : offText)}</small>
              </div>`;
            }).join('')}
          </div>
          <div class="tiny muted" style="margin-top:10px">镜头挡片、麦克风、采集指示灯在孩子进入私人区时会自动合上、断电、熄灭。</div>`
          : '<div class="muted small">暂无房间部件数据。</div>'}
      </div>
    </div>

    <div class="mine-card" style="margin-top:14px">
      <div class="mine-card-hd"><h3>设备反馈</h3><span class="chip">直达运营告警</span></div>
      <div class="mine-body stack" style="gap:8px">
        <div class="field">
          <label>反馈设备</label>
          <select class="input" id="fb-device">
            ${(S.parent.feedbackDevices || []).map((d) => `<option value="${d.id}">${d.icon} ${esc(d.name)}</option>`).join('') || '<option value="">暂无可反馈设备</option>'}
          </select>
        </div>
        <div class="field">
          <label>出现的情况（会推送到运营告警）</label>
          <textarea class="textarea" id="fb-message" rows="3" placeholder="例如：台灯无法点亮 / 机械臂异响 / 屏幕闪烁…"></textarea>
        </div>
        <button class="btn btn-primary btn-block" data-act="feedback-submit">提交反馈</button>
        <div class="tiny muted">提交后运营端会收到「家长反馈」告警，并按告警流程跟进处理。</div>
      </div>
    </div>
  </div>`;
}

function parentDeviceCard(device, idx) {
  const o = S.parent.overview || {};
  const online = device.status === 'online';
  return `
  <div class="dev-card">
    <div class="dev-top">
      <span class="dev-dot ${online ? 'on' : ''}"></span>
      <b>${esc(device.model || '学习设备')}</b>
      <span class="dev-chip ${online ? 'on' : ''}">${online ? '已连接' : '离线'}</span>
      <span class="spacer"></span>
      ${device.battery != null ? `<span class="dev-batt">${device.battery}%<i></i></span>` : ''}
    </div>
    <div class="dev-meta">序列号 ${esc(device.sn || '—')} · 固件 ${esc(device.firmware || '—')} · 当前绑定 ${esc(o.child?.name || '—')}</div>

    <div class="dev-tiles">
      <button class="dev-tile" data-act="device-bind-open" data-idx="${idx}">
        <span class="dev-tile-ico t1">👥</span>
        <span class="dev-tile-text"><b>绑定成员</b><small>切换到哪个孩子</small></span>
      </button>
      <button class="dev-tile" data-act="device-upgrade" data-id="${device.id || ''}">
        <span class="dev-tile-ico t2">⬇️</span>
        <span class="dev-tile-text"><b>固件更新</b><small>当前 ${esc(device.firmware || '最新')}</small></span>
      </button>
      <button class="dev-tile" data-act="consent">
        <span class="dev-tile-ico t4">🛡️</span>
        <span class="dev-tile-text"><b>监护同意</b><small>重新确认授权</small></span>
      </button>
      <button class="dev-tile danger" data-act="wipe" data-id="${device.id || ''}">
        <span class="dev-tile-ico t3">🧹</span>
        <span class="dev-tile-text"><b>清空记录</b><small>重新开始，需谨慎</small></span>
      </button>
    </div>

    <div class="dev-bind" hidden>
      <label style="flex:none;font-size:12px;color:#8B84A9">当前绑定：${esc(o.child?.name || '—')}</label>
      <select class="select bind-select" style="flex:1;min-width:0">${(S.parent.children || []).map((c) => `<option value="${c.id}" ${c.id === S.parent.childId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="btn btn-sm btn-soft" data-act="device-bind" data-id="${device.id || ''}" style="white-space:nowrap">确认切换</button>
    </div>
  </div>`;
}

function parentSubscription() {
  const s = S.parent.subscription || {};
  const sub = s.subscription || {};
  const fallback = [
    { key: 'monthly', l: '基础版 · 39 元/月' },
    { key: 'annual', l: '标准版 · 399 元/年' },
    { key: 'family', l: '家庭版（多孩同享）· 59 元/月' }
  ];
  // 套餐来自管理端「订阅管理 → 套餐管理」，下架的套餐不会出现在这里
  const plans = (s.plans || []).length
    ? s.plans.map((p) => ({ key: p.code || p.id, l: `${p.name} · ¥${p.price}/${Number(p.months) >= 12 ? '年' : '月'}` }))
    : fallback;
  const picked = plans.some((p) => p.key === (S.parent.planPick || 'monthly'))
    ? (S.parent.planPick || plans[0]?.key || 'monthly')
    : (plans[0]?.key || 'monthly');
  const current = (s.plans || []).find((p) => (p.code || p.id) === sub.plan);
  const planLabel = current
    ? `${current.name} ¥${current.price}`
    : ({ monthly: '基础版 39 元/月', annual: '标准版 399 元/年', family: '家庭版 59 元/月' })[sub.plan] || sub.plan || '—';
  return `
  <div class="card">
    <div class="card-hd"><h3>订阅与账号</h3><span class="chip ${sub.status === 'active' ? 'green' : 'gold'}">${({ active: '订阅生效中', cancelled: '已取消', refund_requested: '退款处理中', refunded: '已退款' })[sub.status] || esc(sub.status || '未订阅')}</span></div>
    <div class="card-bd stack" style="gap:8px">
      <div class="sentence"><b>${esc(planLabel)}</b><span>到期 ${esc((sub.expires_at || '').slice(0, 10) || '—')} · ${sub.auto_renew ? '自动续费开' : '自动续费关'}</span></div>
      <div class="tiny muted">选一个套餐后点「续费 / 开通」，订阅只影响内容权益，不影响隐私键、护眼与安全约束。</div>
      <div class="chip-row">
        ${plans.map((p) => `<button class="chip-btn ${picked === p.key ? 'active' : ''}" data-act="plan-pick" data-plan="${p.key}">${p.l}</button>`).join('')}
      </div>
      <div class="row wrap" style="gap:6px">
        <button class="btn btn-sm btn-primary" data-act="sub-action" data-action="renew">续费 / 开通所选套餐</button>
        <button class="btn btn-sm btn-ghost" data-act="sub-action" data-action="cancel">取消自动续费</button>
        <button class="btn btn-sm btn-ghost" data-act="sub-action" data-action="refund">申请退款</button>
      </div>
    </div>
  </div>`;
}

function parentRules() {
  const rule = S.parent.overview?.rules?.[0];
  return `
  <div class="card">
    <div class="card-hd"><h3>家庭约定</h3><span class="chip">设备端生效</span></div>
    <div class="card-bd">
      ${rule ? `
      <div class="rule-grid">
        <div class="field"><label>开始时间</label><input class="input" id="rule-start" value="${esc(rule.start_time)}" /></div>
        <div class="field"><label>结束时间</label><input class="input" id="rule-end" value="${esc(rule.end_time)}" /></div>
        <div class="field"><label>单次上限（分）</label><input class="input" id="rule-single" type="number" value="${rule.max_single_minutes}" /></div>
        <div class="field"><label>休息时长（分）</label><input class="input" id="rule-break" type="number" value="${rule.break_minutes}" /></div>
        <div class="field"><label>就寝时间</label><input class="input" id="rule-sleep" value="${esc(rule.sleep_at)}" /></div>
        <div class="field"><label>适用日期</label><input class="input" value="${esc(rule.weekdays)}" disabled /></div>
      </div>
      <div class="row wrap" style="gap:8px;margin-top:10px">
        <button class="btn btn-primary btn-sm" data-act="save-rule" data-id="${rule.id}">保存规则</button>
        <button class="btn btn-sm btn-ghost" data-act="rule-toggle" data-id="${rule.id}" data-enabled="${rule.enabled ? 0 : 1}">${rule.enabled ? '撤销这条' : '重新启用'}</button>
      </div>` : '<div class="muted small">还没有时间规则。</div>'}
    </div>
  </div>`;
}

/* ============================================================
   维修端
   ============================================================ */
async function loadRepairer() {
  const [overview, tickets, reports] = await Promise.all([
    api('/api/repairer/overview'), api('/api/repairer/tickets'), api('/api/repairer/reports')
  ]);
  S.repairer.me = overview.me;
  S.repairer.stats = overview.stats;
  S.repairer.tickets = tickets.tickets || [];
  S.repairer.reports = reports.reports || [];
}

function renderRepairer(tab) {
  if (tab === 'report') return renderRepairerReport();
  if (tab === 'me') return renderRepairerMe();
  return renderRepairerTickets();
}

function renderRepairerTickets() {
  const all = S.repairer.tickets || [];
  const filter = S.repairer.filter || 'open';
  const rows = filter === 'all' ? all : all.filter((t) => t.status === filter);
  const STATUS = { open: ['待处理', 'red'], processing: ['处理中', 'gold'], resolved: ['已完成', 'green'] };
  const count = (s) => all.filter((t) => t.status === s).length;
  return `
  <div class="stack">
    <div class="notice"><b>我的工单：</b>这里只显示指派给你的设备维修工单。接单后标记「处理中」，修完标记「已完成」并填写维修记录。</div>
    <div class="card">
      <div class="card-hd"><h3>我的工单</h3><span class="chip">待处理 ${count('open')} · 处理中 ${count('processing')} · 已完成 ${count('resolved')}</span></div>
      <div class="card-bd">
        <div class="chip-row" style="margin-bottom:12px">
          ${['open', 'processing', 'resolved', 'all'].map((s) => `
          <button class="chip-btn ${filter === s ? 'active' : ''}" data-act="repairer-filter" data-status="${s}">
            ${s === 'all' ? `全部 ${all.length}` : `${STATUS[s][0]} ${count(s)}`}
          </button>`).join('')}
        </div>
        ${rows.length ? rows.map((t) => `
        <div class="ticket-card" style="border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px">
          <div class="row" style="justify-content:space-between;align-items:center">
            <div>
              <b>${esc(t.title || '设备维修工单')}</b>
              <div class="tiny muted">${esc(t.deviceLabel)} · 优先级 ${esc(t.priority || '普通')}</div>
            </div>
            <span class="chip ${STATUS[t.status]?.[1] || ''}">${STATUS[t.status]?.[0] || t.status}</span>
          </div>
          ${t.body ? `<div class="muted small" style="margin-top:8px">${esc(t.body)}</div>` : ''}
          ${(t.replies || []).length ? `<div class="tiny" style="margin-top:8px;border-top:1px dashed var(--line);padding-top:8px">${t.replies.map((r) => `<div style="margin:4px 0"><b>${esc(r.author)}</b>：${esc(r.body)}</div>`).join('')}</div>` : ''}
          <div class="row wrap" style="gap:8px;margin-top:12px">
            ${t.status === 'open' ? `<button class="btn btn-primary btn-sm" data-act="repairer-take" data-id="${t.id}">接单并开始处理</button>` : ''}
            ${t.status === 'processing' ? `<button class="btn btn-primary btn-sm" data-act="repairer-done" data-id="${t.id}">标记完成</button>` : ''}
            ${t.status !== 'resolved' ? `<button class="btn btn-ghost btn-sm" data-act="repairer-reply" data-id="${t.id}" data-title="${esc(t.title || '')}">写维修记录</button>` : ''}
          </div>
        </div>`).join('') : '<div class="muted small">当前没有符合条件的工单。</div>'}
      </div>
    </div>
  </div>`;
}

function renderRepairerMe() {
  const me = S.repairer.me || {};
  const st = { active: '在岗', leave: '休假', off: '离职' }[me.status] || '—';
  const stats = S.repairer.stats || {};
  return `
  <div class="stack">
    <div class="card">
      <div class="card-hd"><h3>我的信息</h3></div>
      <div class="card-bd">
        <div class="mine-list">
          <div class="mine-row static"><span class="mine-row-ico">👤</span><b>姓名</b><span class="mine-row-val">${esc(me.name || '—')}</span></div>
          <div class="mine-row static"><span class="mine-row-ico">📞</span><b>电话</b><span class="mine-row-val">${esc(me.phone || '—')}</span></div>
          <div class="mine-row static"><span class="mine-row-ico">🛠</span><b>擅长领域</b><span class="mine-row-val">${esc(me.specialty || '—')}</span></div>
          <div class="mine-row static"><span class="mine-row-ico">📌</span><b>在岗状态</b><span class="mine-row-val">${st}</span></div>
        </div>
        <div class="notice" style="margin-top:12px"><b>我的工单统计：</b>待处理 ${stats.open || 0} · 处理中 ${stats.processing || 0} · 已完成 ${stats.resolved || 0} · 共 ${stats.total || 0}</div>
      </div>
    </div>
    <button class="btn btn-danger" data-act="logout">退出登录</button>
  </div>`;
}

function renderRepairerReport() {
  const reports = S.repairer.reports || [];
  const STATUS = { pending: ['待处理', 'red'], read: ['已读', 'gold'], resolved: ['已处理', 'green'] };
  return `
  <div class="stack">
    <div class="notice"><b>现场上报：</b>维修过程中发现问题、需要平台介入或留档时，拍照并填写说明上报到管理后台，管理员会在后台查看处理。</div>
    <button class="btn btn-primary btn-block" data-act="repairer-report-new">📷 拍照上报</button>
    <div class="card" style="margin-top:12px">
      <div class="card-hd"><h3>我的上报</h3><span class="chip">共 ${reports.length} 条</span></div>
      <div class="card-bd">
        ${reports.length ? reports.map((r) => `
        <div class="ticket-card" style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px">
          <div class="row" style="justify-content:space-between;align-items:center">
            <b>${esc(r.title || '（无标题）')}</b>
            <span class="chip ${STATUS[r.status]?.[1] || ''}">${STATUS[r.status]?.[0] || r.status}</span>
          </div>
          ${r.image ? `<img src="${r.image}" alt="" style="max-width:100%;border-radius:8px;margin-top:8px;max-height:220px;object-fit:cover" />` : ''}
          ${r.body ? `<div class="muted small" style="margin-top:8px">${esc(r.body)}</div>` : ''}
          <div class="tiny muted" style="margin-top:6px">${new Date(r.created_at).toLocaleString('zh-CN', { hour12: false })}</div>
        </div>`).join('') : '<div class="muted small">还没有上报记录。</div>'}
      </div>
    </div>
  </div>`;
}

/** 图片压缩：缩放到 maxW 宽、quality 质量，输出 jpeg dataURL。 */
function compressImage(file, maxW = 900, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('图片读取失败'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

function pickRepairImage(cb) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.capture = 'environment';
  input.style.display = 'none';
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try { cb(await compressImage(file)); } catch (e) { toast(e.message, 'bad'); }
  };
  document.body.appendChild(input);
  input.click();
}

/* ============================================================
   管理端
   ============================================================ */
async function loadAdmin() {
  if (S.user.roleScope === 'support') {
    const [alerts, assets] = await Promise.all([
      api('/api/admin/alerts'), api('/api/admin/assets')
    ]);
    S.admin.data = { alerts: alerts.alerts, tickets: [], devices: [], assets: assets.assets, categories: assets.categories };
    S.admin.audit = { logs: [] };
    S.admin.families = [];
    S.admin.config = {};
    S.admin.content = {};
    S.admin.tone = {};
    S.admin.subscriptions = {};
    S.admin.compliance = {};
    return;
  }
  const [data, fam, config, content, tone, subscriptions, assets, staff, repairers, repairReports] = await Promise.all([
    api('/api/admin/dashboard'), api('/api/admin/families'),
    api('/api/admin/config'), api('/api/admin/content'), api('/api/admin/tone'),
    api('/api/admin/subscriptions'), api('/api/admin/assets'),
    api('/api/admin/staff'), api('/api/admin/repairers'), api('/api/admin/repairer-reports')
  ]);
  S.admin.data = { ...data, assets: assets.assets, categories: assets.categories };
  S.admin.staff = staff.staff || [];
  S.admin.repairers = repairers.repairers || [];
  S.admin.repairReports = repairReports.reports || [];
  S.admin.families = fam.families;
  S.admin.config = config;
  S.admin.content = content;
  S.admin.tone = tone;
  S.admin.subscriptions = subscriptions;
  if (!S.admin.familyId && fam.families[0]) S.admin.familyId = fam.families[0].id;
  await loadSpec();
}

async function loadSpec() {
  const [overview, links, machines, levels, redlines, scenarios, flags] = await Promise.all([
    api('/api/spec/overview'), api('/api/spec/links'), api('/api/spec/state-machines'),
    api('/api/spec/data-levels'), api('/api/spec/redlines'), api('/api/spec/scenarios'),
    api('/api/spec/phase-slice')
  ]);
  S.spec = { overview, links, machines, levels, redlines, scenarios, flags };
}

function renderAdmin(tab) {
  if (tab === 'tickets') {
    S.tab.admin = 'alerts';
    return adminAlerts();
  }
  if (S.user.roleScope === 'support' && !SUPPORT_TABS.includes(tab)) {
    S.tab.admin = 'alerts';
    return adminAlerts();
  }
  if (!S.admin.data) return '<div class="card"><div class="card-bd muted">正在加载…</div></div>';
  if (tab === 'families') return adminFamilies();
  if (tab === 'devices') return adminDevices();
  if (tab === 'alerts') return adminAlerts();
  if (tab === 'subs') return adminSubs();
  if (tab === 'orders') return adminOrders();
  if (tab === 'repairers') return adminRepairers();
  if (tab === 'repair-reports') return adminRepairReports();
  return adminOverview();
}

function adminFamilies() {
  const families = S.admin.families || [];
  const view = S.admin.famView || 'list';

  const f = families.find((x) => x.id === S.admin.familyId) || families[0];
  if (view === 'detail' && f) {
    const children = f.children || [];
    const parents = f.parents || [];
    const memberRow = (m, role, btn) => `
      <div class="member-row">
        <div class="avatar ${role}">${esc(m.avatar || m.name[0])}</div>
        <div class="account-meta"><strong>${esc(m.name)}</strong><span>${esc(m.username)}${role === 'child' && m.grade ? ` · ${m.grade} 年级` : ''}</span></div>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-ghost" data-act="pin-reset" data-id="${m.id}">${btn}</button>
      </div>`;
    return `
    <div class="stack">
      <div class="row"><button class="btn btn-ghost btn-sm" data-act="fam-view" data-view="list">← 返回列表</button></div>
      <div class="card">
        <div class="card-hd">
          <h3>人员管理</h3>
          <span class="chip">${parents.length + children.length} 名成员</span>
          <span class="spacer"></span>
          <button class="btn btn-primary btn-sm" data-act="acc-new-open">＋ 新建账号</button>
        </div>
        <div class="card-bd stack" style="gap:8px">
          <div class="section-title">家长（${parents.length}）</div>
          ${parents.map((p) => memberRow(p, 'parent', '重置密码')).join('') || '<div class="muted small">这个家庭还没有家长。</div>'}
          <div class="divider"></div>
          <div class="section-title">孩子（${children.length}）</div>
          ${children.map((c) => memberRow(c, 'child', '改密码')).join('') || '<div class="muted small">这个家庭还没有孩子。</div>'}
        </div>
      </div>
    </div>`;
  }

  /* 列表视图：数据汇总 + 家庭列表 + 新建家庭入口 */
  const totalKids = families.reduce((n, x) => n + (x.children?.length || 0), 0);
  const totalParents = families.reduce((n, x) => n + (x.parents?.length || 0), 0);
  const multiKid = families.filter((x) => (x.children?.length || 0) >= 2).length;
  const stats = [
    { n: families.length, l: '家庭总数', a: '#2B6FEA', ico: '⌂' },
    { n: totalParents, l: '家长总数', a: '#3D7BE0', ico: '👥' },
    { n: totalKids, l: '孩子总数', a: '#E2862D', ico: '🌱' },
    { n: multiKid, l: '多孩家庭', a: '#7C5CE0', ico: '🏠' }
  ];
  return `
  <div class="fam-stats">
    ${stats.map((s) => `
      <div class="fstat" style="--accent:${s.a}">
        <span class="fstat-ico">${s.ico}</span>
        <b>${s.n}</b>
        <span>${s.l}</span>
      </div>`).join('')}
  </div>
  <div class="card">
    <div class="card-hd">
      <h3>家庭列表</h3>
      <span class="chip">${families.length} 个家庭</span>
      <span class="spacer"></span>
      <button class="btn btn-primary btn-sm" data-act="fam-new-open">＋ 新建家庭</button>
    </div>
    <div class="card-bd stack" style="gap:8px">
      ${families.map((x) => `
        <div class="fam-item" data-act="fam-open" data-id="${x.id}">
          <b>${esc(x.name)}</b>
          <span class="chip line">${esc(x.code || '—')}</span>
          <small>${x.children.length} 孩 · ${x.parents.length} 家长</small>
          <button class="fam-jump" data-act="fam-open" data-id="${x.id}" title="查看详情">›</button>
        </div>`).join('') || '<div class="muted small">还没有家庭，点右上角「新建家庭」创建一个。</div>'}
    </div>
  </div>`;
}

function adminSubs() {
  const b = S.admin.subscriptions || {};
  const plans = b.plans || [];
  const onSale = plans.filter((p) => p.status === 'active');
  return `
  <div class="stack">
    <div class="notice"><b>订阅管理：</b>平台当前 <b>${onSale.length} 个在售套餐</b>，家长端「我的 → 订阅与账号」里只能看到在售套餐；下架不影响已生效的订阅。订阅只影响内容权益，隐私键、护眼与安全约束始终保留。当前累计订阅收入 ¥${b.monthlyRevenue || 0}。</div>
    <div class="card">
      <div class="card-hd"><h3>套餐管理</h3><span class="right"><button class="btn btn-sm btn-primary" data-act="plan-new">新建套餐</button></span></div>
      <div class="card-bd stack" style="gap:6px">
        ${plans.map((p) => `<div class="objection" style="padding:12px 13px">
          <div class="row">
            <b class="small">${esc(p.name)}</b>
            <span class="chip gold">¥${p.price}/${Number(p.months) >= 12 ? '年' : '月'}</span>
            <span class="chip ${p.status === 'active' ? 'green' : 'line'}">${p.status === 'active' ? '在售中' : '已下架'}</span>
            <span class="spacer"></span>
            <button class="btn btn-sm btn-ghost" data-act="plan-edit" data-id="${p.id}">编辑</button>
            ${p.status === 'active'
              ? `<button class="btn btn-sm btn-danger" data-act="plan-toggle" data-id="${p.id}" data-status="off">下架</button>`
              : `<button class="btn btn-sm btn-primary" data-act="plan-toggle" data-id="${p.id}" data-status="active">重新上架</button>`}
          </div>
          <div class="tiny muted">权益说明：${esc(p.description || '—')}</div>
        </div>`).join('') || '<div class="muted small">还没有套餐，点右上角「新建套餐」创建。</div>'}
      </div>
    </div>
  </div>`;
}

function adminOrders() {
  const b = S.admin.subscriptions || {};
  const orders = b.orders || [];
  const deviceCounts = b.deviceCounts || {};
  const famName = (id) => (S.admin.families || []).find((f) => f.id === id)?.name || id;
  const rows = orders.map((o) => ({
    fam: famName(o.family_id),
    dev: `${deviceCounts[o.family_id] || 0} 套学习终端`,
    item: o.item,
    amount: `¥${o.amount}`,
    status: ({ paid: '已支付', refunded: '已退款' })[o.status] || o.status
  }));
  const f = S.admin.orderFilters || { q: '', family: '', device: '', item: '', status: '' };
  const filtered = rows.filter((r) =>
    (!f.q || `${r.fam}${r.dev}${r.item}${r.status}`.toLowerCase().includes(String(f.q).toLowerCase()))
    && (!f.family || r.fam === f.family)
    && (!f.device || r.dev === f.device)
    && (!f.item || r.item === f.item)
    && (!f.status || r.status === f.status)
  );
  // 每一列的可选值都从订单里实际取，选中哪个就只显示哪一类
  const opts = (key) => [...new Set(rows.map((r) => r[key]))];
  const open = S.admin.odOpen || null;
  const fields = [
    { key: 'family', all: '全部家庭', val: f.family, list: opts('fam') },
    { key: 'device', all: '全部设备', val: f.device, list: opts('dev') },
    { key: 'item', all: '全部项目', val: f.item, list: opts('item') },
    { key: 'status', all: '全部状态', val: f.status, list: opts('status') }
  ];
  const activeCount = [f.q, f.family, f.device, f.item, f.status].filter(Boolean).length;
  return `
  <div class="stack">
    <div class="notice"><b>订单管理：</b>全部交易流水，含硬件购买（学习终端等）与订阅续费，退款订单会标记为「已退款」。设备列显示该家庭的学习终端套数——一套终端对应一个订阅套餐，两套终端就需要购买两套套餐。订单只用于对账与售后追溯，不影响孩子的隐私键、护眼与安全约束。</div>
    <div class="card">
      <div class="card-hd"><h3>订单流水</h3><span class="chip">硬件 + 订阅 · ${activeCount ? `筛选出 ${filtered.length}/${rows.length} 笔` : `共 ${rows.length} 笔`}</span></div>
      <div class="card-bd">
        <div class="od-bar">
          <input class="input" id="od-q" placeholder="家庭 / 设备 / 项目" value="${esc(f.q || '')}" style="max-width:190px" />
          ${fields.map((fd) => `
          <div class="od-field">
            <button class="od-btn ${fd.val ? 'active' : ''} ${open === fd.key ? 'open' : ''}" data-act="od-toggle" data-key="${fd.key}">
              <span>${esc(fd.val || fd.all)}</span><span class="caret">▾</span>
            </button>
            ${open === fd.key && S.admin.odRect ? `<div class="od-menu" style="position:fixed;top:${S.admin.odRect.top}px;left:${S.admin.odRect.left}px">
              <div class="od-item ${!fd.val ? 'on' : ''}" data-act="od-pick" data-key="${fd.key}" data-v="">${fd.all}${!fd.val ? '<span class="ck">✓</span>' : ''}</div>
              ${fd.list.map((o) => `<div class="od-item ${fd.val === o ? 'on' : ''}" data-act="od-pick" data-key="${fd.key}" data-v="${esc(o)}">${esc(o)}${fd.val === o ? '<span class="ck">✓</span>' : ''}</div>`).join('')}
            </div>` : ''}
          </div>`).join('')}
          <button class="od-go" data-act="od-apply">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M3 5h18l-7 8v5l-4 2v-7L3 5z"/></svg>
            查询
          </button>
          <button class="od-reset" data-act="order-reset">重置</button>
        </div>
        <div style="max-height:420px;overflow:auto">
          <table class="table"><thead><tr><th>家庭</th><th>设备</th><th>项目</th><th>金额</th><th>状态</th></tr></thead><tbody>
            ${filtered.map((r) => `<tr>
              <td class="tiny">${esc(r.fam)}</td>
              <td class="tiny">${esc(r.dev)}</td>
              <td class="tiny">${esc(r.item)}</td>
              <td>${esc(r.amount)}</td>
              <td><span class="chip ${r.status === '已支付' ? 'green' : r.status === '已退款' ? 'line' : 'gold'}">${esc(r.status)}</span></td>
            </tr>`).join('') || '<tr><td colspan="5" class="muted small">没有符合条件的订单。</td></tr>'}
          </tbody></table>
        </div>
      </div>
    </div>
  </div>`;
}

function adminRepairers() {
  const all = S.admin.repairers || [];
  const filter = S.admin.repFilter || 'all';
  const rows = filter === 'all' ? all : all.filter((r) => r.status === filter);
  const STATUS = { active: ['在岗', 'green'], leave: ['休假', 'gold'], off: ['离职', 'line'] };
  const count = (s) => all.filter((r) => r.status === s).length;
  return `
  <div class="stack">
    <div class="notice"><b>维修人员管理：</b>维修团队的台账——姓名、联系方式、擅长领域与在岗状态。派发设备工单时按姓名关联，在办工单列实时统计每个人手上未完结的工单数；离职人员的记录保留在台账中便于追溯，但不再派新单。</div>
    <div class="card">
      <div class="card-hd">
        <h3>维修人员</h3>
        <span class="chip">在岗 ${count('active')} · 休假 ${count('leave')} · 离职 ${count('off')} · 共 ${all.length} 人</span>
        <span class="spacer"></span>
        <button class="btn btn-primary btn-sm" data-act="repairer-new">＋ 新增维修人员</button>
      </div>
      <div class="card-bd">
        <div class="chip-row" style="margin-bottom:12px">
          ${['all', 'active', 'leave', 'off'].map((s) => `
          <button class="chip-btn ${filter === s ? 'active' : ''}" data-act="rep-filter" data-status="${s}">
            ${s === 'all' ? `全部 ${all.length}` : `${STATUS[s][0]} ${count(s)}`}
          </button>`).join('')}
        </div>
        <div style="max-height:420px;overflow:auto">
          <table class="table"><thead><tr><th>姓名</th><th>电话</th><th>擅长领域</th><th>状态</th><th>在办工单</th><th>备注</th><th>操作</th></tr></thead><tbody>
            ${rows.map((r) => `<tr>
              <td><strong>${esc(r.name)}</strong></td>
              <td class="tiny">${esc(r.phone || '—')}</td>
              <td class="tiny">${esc(r.specialty || '—')}</td>
              <td><span class="chip ${(STATUS[r.status] || ['', ''])[1]}">${(STATUS[r.status] || [r.status])[0]}</span></td>
              <td>${r.openTickets ? `<b>${r.openTickets}</b> 单在办` : '<span class="muted">空闲</span>'}</td>
              <td class="tiny muted">${esc(r.note || '—')}</td>
              <td>
                <button class="btn btn-ghost btn-sm" data-act="repairer-edit" data-id="${r.id}">编辑</button>
                <button class="btn btn-danger btn-sm" data-act="repairer-del" data-id="${r.id}" data-name="${esc(r.name)}">删除</button>
              </td>
            </tr>`).join('') || '<tr><td colspan="7" class="muted small">没有符合条件的人员。</td></tr>'}
          </tbody></table>
        </div>
      </div>
    </div>
  </div>`;
}

function adminRepairReports() {
  const reports = S.admin.repairReports || [];
  const STATUS = { pending: ['待处理', 'red'], read: ['已读', 'gold'], resolved: ['已处理', 'green'] };
  return `
  <div class="stack">
    <div class="notice"><b>维修上报：</b>维修人员在维修端拍照上报的现场情况。查看后可标记「已读」，处理完毕后标记「已处理」。</div>
    <div class="card">
      <div class="card-hd"><h3>上报列表</h3><span class="chip">共 ${reports.length} 条</span></div>
      <div class="card-bd">
        ${reports.length ? reports.map((r) => `
        <div class="ticket-card" style="border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px">
          <div class="row" style="justify-content:space-between;align-items:center">
            <div>
              <b>${esc(r.title || '（无标题）')}</b>
              <div class="tiny muted">${esc(r.repairer_name)} · ${new Date(r.created_at).toLocaleString('zh-CN', { hour12: false })}</div>
            </div>
            <span class="chip ${STATUS[r.status]?.[1] || ''}">${STATUS[r.status]?.[0] || r.status}</span>
          </div>
          ${r.image ? `<img src="${r.image}" alt="" style="max-width:100%;border-radius:8px;margin-top:8px;max-height:260px;object-fit:cover" />` : ''}
          ${r.body ? `<div class="muted small" style="margin-top:8px">${esc(r.body)}</div>` : ''}
          <div class="row wrap" style="gap:8px;margin-top:10px">
            ${r.status === 'pending' ? `<button class="btn btn-ghost btn-sm" data-act="repair-report-status" data-id="${r.id}" data-status="read">标记已读</button>` : ''}
            ${r.status !== 'resolved' ? `<button class="btn btn-primary btn-sm" data-act="repair-report-status" data-id="${r.id}" data-status="resolved">标记已处理</button>` : ''}
            <button class="btn btn-danger btn-sm" data-act="repair-report-del" data-id="${r.id}" data-title="${esc(r.title || '')}">删除</button>
          </div>
        </div>`).join('') : '<div class="muted small">还没有上报记录。</div>'}
      </div>
    </div>
  </div>`;
}

function repairerFormFields(rp = {}) {
  const STATUS = [['active', '在岗'], ['leave', '休假'], ['off', '离职']];
  return `
  <div class="field"><label>姓名</label><input class="input" id="rp-name" value="${esc(rp.name || '')}" placeholder="比如：王师傅" /></div>
  <div class="field"><label>登录账号（可选，填了才能登录维修端）</label><input class="input" id="rp-username" value="${esc(rp.username || '')}" placeholder="3-24 位字母 / 数字 / 下划线" autocomplete="off" /></div>
  <div class="field"><label>登录密码（${rp.username ? '留空则不改' : '4-20 位'})</label><input class="input" id="rp-pin" type="password" placeholder="${rp.username ? '留空不改密码' : '比如 1234'}" autocomplete="new-password" /></div>
  <div class="field"><label>电话</label><input class="input" id="rp-phone" value="${esc(rp.phone || '')}" placeholder="13800000000" /></div>
  <div class="field"><label>擅长领域</label><input class="input" id="rp-specialty" value="${esc(rp.specialty || '')}" placeholder="机械臂 / 电子纸 / 主控板…" /></div>
  <div class="field"><label>在岗状态</label><select class="input" id="rp-status">
    ${STATUS.map(([v, l]) => `<option value="${v}" ${rp.status === v ? 'selected' : ''}>${l}</option>`).join('')}
  </select></div>
  <div class="field"><label>备注</label><input class="input" id="rp-note" value="${esc(rp.note || '')}" placeholder="负责片区 / 返岗时间等" /></div>`;
}

function readRepairerForm() {
  return {
    name: document.getElementById('rp-name')?.value.trim() || '',
    username: document.getElementById('rp-username')?.value.trim() || '',
    pin: document.getElementById('rp-pin')?.value || '',
    phone: document.getElementById('rp-phone')?.value.trim() || '',
    specialty: document.getElementById('rp-specialty')?.value.trim() || '',
    status: document.getElementById('rp-status')?.value || 'active',
    note: document.getElementById('rp-note')?.value.trim() || ''
  };
}

function adminOverview() {
  const d = S.admin.data;
  const o = d.overview;
  const fam = S.admin.families || [];
  const children = fam.reduce((n, f) => n + (f.children?.length || 0), 0);
  const parents = fam.reduce((n, f) => n + (f.parents?.length || 0), 0);
  const relations = fam.reduce((n, f) => n + (f.links?.length || 0), 0);
  const spec = S.spec || {};
  const counts = spec.overview?.counts || {};
  const redlines = spec.redlines || {};
  const levels = spec.levels?.levels || [];
  const pendingAlerts = d.alerts.filter((a) => !a.ack).length;
  const todoCount = o.pending + pendingAlerts;
  const deVal = (key) => parseFloat(String((d.desensitized || []).find((x) => x.key === key)?.value || '0')) || 0;
  const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const kpis = [
    { label: '家庭总数', value: o.families, sub: `${children} 个孩子 · ${parents} 位家长`, tag: 'FAMILY' },
    { label: '设备在线率', value: `${o.onlineRate}%`, sub: `${o.online} / ${o.devices} 台在线`, tag: 'DEVICE' },
    { label: '管理关系', value: relations, sub: `${relations} 条家长—孩子链路`, tag: 'LINK' },
    { label: '待激活', value: o.pending, sub: '等待人工核对凭证', tag: 'PENDING' },
    { label: '未处理告警', value: pendingAlerts, sub: '来自家长端设备反馈', tag: 'ALERT' },
    { label: '红线通过', value: `${redlines.passed || 0}/${redlines.total || counts.redlines || 14}`, sub: '规则与本机证据自检', tag: 'SAFE' }
  ];
  return `
  <div class="cockpit-screen">
    <div class="cockpit-head">
      <div>
        <div class="cockpit-kicker">MINGCHUANG · PLATFORM COCKPIT</div>
        <h3 class="cockpit-title">平台数据驾驶舱</h3>
        <div class="cockpit-sub">家庭 · 设备 · 链路 · 数据分级 · 风险，一屏总览</div>
      </div>
      <div class="cockpit-status">
        <span class="cockpit-live"><i></i> LIVE</span>
        <span class="cockpit-clock">${now}</span>
        <span class="cockpit-chip">L0 不出设备</span>
      </div>
    </div>

    <div class="cockpit-kpis">
      ${kpis.map((k) => `
        <div class="ckpi">
          <div class="ckpi-tag">${esc(k.tag)}</div>
          <div class="ckpi-num">${esc(String(k.value))}</div>
          <div class="ckpi-label">${esc(k.label)}</div>
          <div class="ckpi-sub">${esc(k.sub)}</div>
        </div>`).join('')}
    </div>

    <div class="cockpit-grid">
      <section class="cockpit-panel">
        <h4>设备运行态势 <span>DEVICE HEALTH</span></h4>
        <div class="cockpit-dual">
          <div class="cockpit-donut" style="--p:${o.onlineRate}%"><div><b>${o.onlineRate}%</b><span>在线率</span></div></div>
          <div class="cockpit-bars">
            ${[
              { name: '已激活', value: o.active, total: o.devices, color: '#49e0b8' },
              { name: '待激活', value: o.pending, total: o.devices, color: '#ffc857' },
              { name: '离线', value: o.devices - o.online, total: o.devices, color: '#6b8cff' }
            ].map((b) => `
              <div class="cockpit-bar-row">
                <div class="row"><span>${esc(b.name)}</span><b>${b.value}</b></div>
                <div class="cockpit-bar"><i style="width:${o.devices ? Math.round(b.value / o.devices * 100) : 0}%;background:${b.color}"></i></div>
              </div>`).join('')}
          </div>
        </div>
        <div class="cockpit-foot">监控只到结构化指标</div>
      </section>

      <section class="cockpit-panel">
        <h4>脱敏运营指标 <span>STRUCTURED</span></h4>
        <div class="cockpit-metrics">
          <div><b>${o.dailyActiveChildren || 0}</b><span>今日活跃孩子</span></div>
          <div><b>${o.activeFamilies || 0}</b><span>今日活跃家庭</span></div>
          <div><b>${o.parentWeeklyActive || 0}</b><span>家长周活</span></div>
          <div><b>${o.focusMinutesToday || 0}</b><span>专注分钟</span></div>
        </div>
        <div class="cockpit-bars" style="margin-top:10px">
          <div class="cockpit-bar-row"><div class="row"><span>坐姿达标率</span><b>${o.posturePassRate || 0}%</b></div>
            <div class="cockpit-bar"><i style="width:${o.posturePassRate || 0}%;background:#49e0b8"></i></div></div>
        </div>
        <div class="cockpit-foot">只见结构化指标：激活量、日活、家长周活、坐姿、专注时长</div>
      </section>

      <section class="cockpit-panel">
        <h4>质量与合规指标 <span>QUALITY</span></h4>
        <div class="cockpit-bars">
          ${[
            { name: '学习区识别准确率', pct: deVal('recognize'), display: `${deVal('recognize')}%`, color: '#49e0b8' },
            { name: '坐姿达标率', pct: deVal('posture_pass'), display: `${deVal('posture_pass')}%`, color: '#5fd8ff' },
            { name: '私人误判率', pct: Math.max(4, deVal('private_false')), display: `${deVal('private_false')}%`, color: '#ffc857' },
            { name: '平均单次专注', pct: Math.min(100, Math.round(deVal('avg_focus') / 30 * 100)), display: `${deVal('avg_focus')} 分钟`, color: '#6b8cff' }
          ].map((b) => `
            <div class="cockpit-bar-row">
              <div class="row"><span>${esc(b.name)}</span><b>${esc(b.display)}</b></div>
              <div class="cockpit-bar"><i style="width:${Math.max(4, Math.round(b.pct))}%;background:${b.color}"></i></div>
            </div>`).join('')}
        </div>
        <div class="cockpit-levels">
          ${levels.slice(0, 3).map((l) => `<span class="cockpit-level">${esc(l.level || l.name || '')} · ${esc(l.name || '')}</span>`).join('')}
        </div>
        <div class="cockpit-foot">目标：识别 ≥92% · 误判低于 0.5% · 单次专注中位数 ≥18 分钟；原始影像、音频不进管理端</div>
      </section>

      <section class="cockpit-panel">
        <h4>风险与待办 <span>OPERATIONS</span></h4>
        <div class="cockpit-bars">
          ${[
            { name: '待激活设备', value: o.pending, tab: 'devices', color: '#ffc857' },
            { name: '未处理告警', value: pendingAlerts, tab: 'alerts', color: '#ff7a9c' }
          ].map((b) => `
            <button class="cockpit-risk" data-act="tab" data-tab="${b.tab}">
              <div class="row"><span>${esc(b.name)}</span><b>${b.value}</b></div>
              <div class="cockpit-bar"><i style="width:${todoCount ? Math.max(4, Math.round(b.value / todoCount * 100)) : 0}%;background:${b.color}"></i></div>
            </button>`).join('')}
        </div>
        <div class="cockpit-foot ${todoCount ? 'warn' : ''}">${todoCount ? `${todoCount} 项需要处理，点击条目直达对应页面` : '当前没有待处理事项'}</div>
      </section>
    </div>
  </div>`;
}

function assetKindMatch(a, key) {
  if (!key || key === 'all') return true;
  if (key === 'terminal') return !a.kind;
  return a.kind === key;
}
function assetFilterChips(activeKey, actName) {
  const cats = S.admin.data?.categories || [];
  return [
    `<button class="chip-btn ${activeKey === 'all' ? 'active' : ''}" data-act="${actName}" data-key="all">全部</button>`,
    ...cats.map((c) => `<button class="chip-btn ${activeKey === c.key ? 'active' : ''}" data-act="${actName}" data-key="${c.key}">${esc(c.label)}</button>`)
  ].join('');
}
function kindChip(kind) {
  if (!kind) return '<span class="chip line">学习终端</span>';
  const cats = S.admin.data?.categories || [];
  const label = cats.find((c) => c.key === kind)?.label || kind;
  return `<span class="chip">${esc(label)}</span>`;
}

function adminDevices() {
  const d = S.admin.data;
  const assets = d.assets || [];
  const families = S.admin.families || [];

  /* 详情视图：某个家庭名下的学习终端 + 房间部件 */
  if (S.admin.devView === 'detail' && S.admin.devFamilyId) {
    const fam = families.find((x) => x.id === S.admin.devFamilyId);
    const children = fam?.children || [];
    const famAssets = assets.filter((a) => a.familyId === S.admin.devFamilyId);
    const filter = S.admin.devFilter || 'all';
    const list = famAssets.filter((a) => assetKindMatch(a, filter));
    const terminalCount = famAssets.filter((a) => a.category === 'terminal').length;
    const roomCount = famAssets.filter((a) => a.category === 'room').length;
    return `
    <div class="stack">
      <div class="row"><button class="btn btn-ghost btn-sm" data-act="dev-back">← 返回家庭列表</button></div>
      <div class="card">
        <div class="card-hd">
          <h3>设备列表</h3>
          <span class="chip">${famAssets.length} 台（终端 ${terminalCount} · 部件 ${roomCount}）</span>
          <span class="spacer"></span>
          <button class="btn btn-primary btn-sm" data-act="dev-new-open">＋ 新建设备</button>
        </div>
        <div class="card-bd" style="padding-top:10px">
          <div class="chip-row" style="margin-bottom:12px">${assetFilterChips(filter, 'dev-filter')}</div>
          <table class="table">
            <thead><tr><th>设备</th><th>归属</th><th>状态</th><th>激活</th><th>最近上报</th><th>操作</th></tr></thead>
            <tbody>
              ${list.map((a) => a.category === 'room' ? `
                <tr>
                  <td><b>${a.icon} ${esc(a.name)}</b></td>
                  <td class="tiny">${esc(a.childName || '—')}</td>
                  <td><span class="chip ${a.status === 'on' ? 'green' : 'line'}">${a.status === 'on' ? '供电' : '待机'}</span></td>
                  <td><span class="chip green">已激活</span></td>
                  <td class="tiny muted">${hhmm(a.lastSeen)}</td>
                  <td>
                    <button class="btn btn-sm btn-ghost" data-act="rebind-open" data-id="${a.id}" data-category="room">换绑孩子</button>
                    <button class="btn btn-sm btn-ghost" data-act="device-del" data-id="${a.id}" data-category="room" data-name="${esc(a.name)}">删除</button>
                  </td>
                </tr>` : `
                <tr>
                  <td><b>${esc(a.model)}</b><div class="tiny muted mono">${esc(a.sn)}</div></td>
                  <td class="tiny">${esc(a.childName || '—')}</td>
                  <td><span class="chip ${a.status === 'online' ? 'green' : 'line'}">${a.status === 'online' ? '在线' : '离线'}</span></td>
                  <td><span class="chip green">已激活</span></td>
                  <td class="tiny muted">${hhmm(a.lastSeen)}</td>
                  <td>
                    <button class="btn btn-sm btn-ghost" data-act="rebind-open" data-id="${a.id}" data-category="terminal">换绑孩子</button>
                    <button class="btn btn-sm btn-ghost" data-act="device-del" data-id="${a.id}" data-category="terminal" data-name="${esc(a.model)}">删除</button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>`;
  }

  /* 列表视图：按家庭分组展示设备数量，点跳转进入该家庭设备详情 */
  return `
  <div class="card">
    <div class="card-hd"><h3>家庭设备</h3><span class="chip">${families.length} 个家庭</span></div>
    <div class="card-bd stack" style="gap:8px">
      ${families.map((f) => {
        const famAssets = assets.filter((a) => a.familyId === f.id);
        const t = famAssets.filter((a) => a.category === 'terminal').length;
        const r = famAssets.filter((a) => a.category === 'room').length;
        return `
        <div class="fam-item" data-act="dev-open" data-id="${f.id}">
          <b>${esc(f.name)}</b>
          <span class="chip line">${esc(f.code || '—')}</span>
          <small>${t} 台终端 · ${r} 个部件</small>
          <button class="fam-jump" data-act="dev-open" data-id="${f.id}" title="查看设备">›</button>
        </div>`;
      }).join('') || '<div class="muted small">还没有家庭。</div>'}
    </div>
  </div>`;
}

function adminAlerts() {
  const d = S.admin.data;
  const filter = S.admin.alertFilter || 'all';
  const list = d.alerts.filter((a) => assetKindMatch(a, filter));
  const pending = d.alerts.filter((a) => !a.ack).length;
  return `
  <div class="card">
    <div class="card-hd"><h3>设备告警</h3><span class="chip ${pending ? 'red' : 'green'}">${pending} 条未处理</span></div>
    <div class="card-bd stack">
      <div class="notice">告警全部来自<b>家长端「设备反馈」</b>：家长选择设备并描述出现的情况后，会在这里收到带家庭标识的告警。按类别筛选；确认告警，必要时去工单页建单跟进。</div>
      <div class="chip-row">${assetFilterChips(filter, 'alert-filter')}</div>
      ${list.map((a) => `
        <div class="objection ${!a.ack ? 'pending' : ''}" style="padding:12px 14px">
          <div class="row">
            <span class="fam-badge">🏠 ${esc(a.family || '未绑定')}</span>
            ${kindChip(a.kind)}
            <span class="small">${esc(a.message)}</span></div>
          <div class="row"><span class="tiny muted">${esc(a.code)} · ${hhmm(a.ts)}</span><span class="spacer"></span>
            ${!a.ack ? `<button class="btn btn-sm btn-primary" data-act="alert-dispatch" data-id="${a.id}">派发工单</button>` : '<span class="chip green">已派发</span>'}</div>
        </div>`).join('') || '<div class="muted small">这个分类下还没有告警。</div>'}
    </div>
  </div>`;
}

/* ============================================================
   事件
   ============================================================ */
document.addEventListener('change', async (e) => {
  if (e.target.id === 'od-q') {
    const q = e.target.value.trim();
    S.admin.orderFilters = { ...(S.admin.orderFilters || { family: '', device: '', item: '', status: '' }), q };
    renderShell();
    return;
  }
  const sig = e.target.closest('[data-sig]');
  if (sig) {
    S.kid.signals[sig.dataset.sig] = sig.value;
    return;
  }
  const rebind = e.target.closest('[data-act="device-rebind"]');
  if (rebind && rebind.value) {
    try {
      await api(`/api/admin/devices/${rebind.dataset.id}/rebind`, { method: 'POST', body: { childId: rebind.value } });
      await loadAdmin(); renderShell(); toast('设备已换绑', 'good');
    } catch (err) { toast(err.message, 'bad'); }
    return;
  }
  const devType = e.target.closest('[data-act="dev-type"]');
  if (devType) {
    const isTerminal = devType.value === 'terminal';
    const fields = document.getElementById('dev-terminal-fields');
    if (fields) fields.hidden = !isTerminal;
    if (isTerminal) {
      // 学习终端只绑定一个孩子：保留最后一次点击的选择
      const picks = [...document.querySelectorAll('#dev-children .child-pick.active')];
      picks.slice(0, -1).forEach((b) => b.classList.remove('active'));
    }
    return;
  }
});

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    // 点在筛选区以外时收起展开的下拉面板
    if (S.admin?.odOpen && !e.target.closest('.od-field')) {
      S.admin.odOpen = null;
      document.querySelector('.od-menu')?.remove();
    }
    return;
  }
  const act = el.dataset.act;

  try {
    if (act === 'od-toggle') {
      const key = el.dataset.key;
      if (S.admin.odOpen === key) {
        S.admin.odOpen = null;
      } else {
        // 记录按钮位置：面板用 fixed 定位渲染，避免被卡片的 overflow 裁剪
        const r = el.getBoundingClientRect();
        S.admin.odRect = { top: r.bottom + 6, left: r.left };
        S.admin.odOpen = key;
      }
      renderShell();
      return;
    }
    if (act === 'od-pick') {
      S.admin.orderFilters = { ...(S.admin.orderFilters || { q: '', family: '', device: '', item: '', status: '' }), [el.dataset.key]: el.dataset.v || '' };
      S.admin.odOpen = null;
      renderShell();
      return;
    }
    if (act === 'od-apply') {
      const q = document.getElementById('od-q')?.value.trim() || '';
      S.admin.orderFilters = { ...(S.admin.orderFilters || { family: '', device: '', item: '', status: '' }), q };
      S.admin.odOpen = null;
      renderShell();
      return;
    }
    if (act === 'ocr-confirm') {
      const text = document.getElementById('ocr-text')?.value.trim() || '';
      const pending = S.pendingOcr || {};
      if (pending.targetId) {
        const target = document.getElementById(pending.targetId);
        if (target) target.value = text;
      }
      closeModal();
      S.pendingOcr = null;
      if (text && pending.autoSend) {
        if (pending.targetId === 'chat-text') await sendChat(text, 'photo');
        else await runCorrection(text, 'photo');
      }
      return;
    }
    if (act === 'pick-account') {
      document.getElementById('login-user').value = el.dataset.username;
      document.querySelectorAll('.account-card').forEach((c) => c.classList.remove('active'));
      el.classList.add('active');
      return;
    }
    if (act === 'show-register') {
      renderAppRegister();
      return;
    }
    if (act === 'show-admin-register') {
      renderPortalLogin('register');
      return;
    }
    if (act === 'show-login') {
      const appRole = appRoleFromPath();
      if (appRole) renderAppLogin(appRole);
      else renderPortalLogin();
      return;
    }
    if (act === 'register') {
      await doRegister();
      return;
    }
    if (act === 'admin-register') {
      await doAdminRegister();
      return;
    }
    if (act === 'login') {
      await doLogin(
        document.getElementById('login-user').value.trim(),
        document.getElementById('login-pin').value.trim()
      );
      return;
    }
    if (act === 'open-app') {
      const win = openAppWindow(el.dataset.role);
      if (win) win.focus();
      return;
    }
    if (act === 'install-app') {
      if (installPrompt) {
        installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
      } else {
        toast('点浏览器地址栏的「安装应用」，装好后就有独立图标', 'bad');
      }
      return;
    }
    if (act === 'logout') {
      localStorage.removeItem(authKey());
      S.token = null; S.user = null; S.kid = { overview: null, chat: [], room: null, zone: null, session: null, signals: null, parse: null, lastReply: null, objections: [] };
      S.parent = { childId: null, overview: null, weekly: null, objections: null, parse: null, children: [] };
      S.admin = { data: null, audit: null };
      renderLogin();
      return;
    }
    if (act === 'close-modal' || act === 'modal-mask') {
      if (e.target === el || act === 'close-modal') {
        if (rewardSession) closeRewardPlayer();
        else closeModal();
      }
      return;
    }
    if (act === 'tab') {
      S.tab[S.user.role] = el.dataset.tab;
      if (S.user.role === 'child') {
        S.kid.sub = null;
        if (el.dataset.tab === 'chat') S.kid.chatView = [];
      }
      if (S.user.role === 'parent') S.parent.sub = null;
      renderShell();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'kid-nav') {
      S.kid.sub = el.dataset.view || null;
      renderShell();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'kid-back') {
      S.kid.sub = null;
      renderShell();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'parent-nav') {
      S.parent.sub = el.dataset.view || null;
      renderShell();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (act === 'parent-back') {
      S.parent.sub = null;
      renderShell();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    /* ------------------------------ 孩子端 ------------------------------ */
    if (S.user.role === 'child') {
      if (act === 'device-toggle') {
        const out = await api(`/api/child/room-devices/${el.dataset.id}/toggle`, { method: 'POST', body: {} });
        S.kid.roomDevices = { devices: out.devices };
        renderShell();
        return;
      }
      if (act === 'privacy-toggle') {
        const isPrivate = S.kid.zone?.state?.zone === 'private';
        const out = await api('/api/child/privacy-key', { method: 'POST', body: { on: !isPrivate } });
        S.kid.zone = await api('/api/child/zone');
        toast(out.xiaoman || '已切换', 'good');
        renderShell();
        return;
      }
      if (act === 'move-task') {
        const tasks = [...S.kid.overview.tasks].sort((a, b) => a.order_index - b.order_index);
        const i = tasks.findIndex((t) => t.id === el.dataset.id);
        const j = i + Number(el.dataset.dir);
        if (j < 0 || j >= tasks.length) return;
        [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
        await api('/api/child/tasks/reorder', { method: 'POST', body: { ids: tasks.map((t) => t.id) } });
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'task-talk') {
        const task = S.kid.overview.tasks.find((t) => t.id === el.dataset.id);
        openModal({
          title: '我有话说',
          sub: `这一项：${esc(task.title)} · 今天还能讲价 ${S.kid.overview.quota.left} 次`,
          body: `<div class="stack">
            <div class="small muted">挑一个理由。系统会把这句话中性地带给家长，不会写成“拒绝完成作业”。</div>
            ${S.meta.objectionReasons.map((r) => `<button class="btn btn-ghost" style="justify-content:flex-start" data-act="obj-send" data-id="${task.id}" data-reason="${r.key}">${esc(r.label)}</button>`).join('')}
            <input class="input" id="obj-note" placeholder="想补一句也行（选填）" />
          </div>`
        });
        return;
      }
      if (act === 'obj-send') {
        const note = document.getElementById('obj-note')?.value.trim();
        const out = await api(`/api/child/tasks/${el.dataset.id}/objection`, { method: 'POST', body: { reason: el.dataset.reason, note } });
        closeModal();
        toast(out.childText, 'good');
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'task-hint') {
        await showHint(el.dataset.id);
        return;
      }
      if (act === 'hint-demo') {
        const task = S.kid.overview.tasks.find((t) => t.subject === '数学') || S.kid.overview.tasks[0];
        await showHint(task.id);
        return;
      }
      if (act === 'task-start') {
        const out = await api('/api/child/focus/start', { method: 'POST', body: { task_id: el.dataset.id, mode: S.kid.mode || '写作业' } });
        S.kid.session = out.session;
        S.kid.lastReply = out.xiaoman;
        toast(out.xiaoman.text, 'good');
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'focus-tick') {
        const out = await api(`/api/child/focus/${S.kid.session.id}/tick`, {
          method: 'POST', body: { minutes: 1, preset: el.dataset.preset, distracted: el.dataset.distracted }
        });
        S.kid.session = out.session;
        const fb = document.getElementById('focus-feedback');
        const msgs = [];
        if (out.reminder) msgs.push(`第 ${out.reminder.level} 级提醒：${out.reminder.text}`);
        if (out.xiaoman) msgs.push(out.xiaoman.text);
        if (out.coin) msgs.push(`+${out.coin.delta} 枚专注币`);
        if (!msgs.length) msgs.push(`专注 ${Math.round(out.session.focused_minutes)} 分钟 · ${out.posture.childLine}`);
        if (fb) fb.innerHTML = msgs.map((m) => `<div>${esc(m)}</div>`).join('');
        S.kid.session = out.session;
        if (out.coin) {
          if (S.kid.rewards) S.kid.rewards.coins = out.coin.balance;
          if (S.kid.overview?.rewards) S.kid.overview.rewards.coins = out.coin.balance;
          document.querySelectorAll('.m-coin, .coin-chip').forEach((chip) => {
            chip.textContent = `专注币 ${out.coin.balance}`;
          });
        }
        // 只更新专注面板，避免整页重绘
        const ring = document.querySelector('.focus-ring');
        if (ring && S.kid.session) {
          const mins = Math.round(S.kid.session.focused_minutes);
          const p = Math.min(100, Math.round((mins / (S.kid.session.planned_minutes || 15)) * 100));
          ring.style.setProperty('--p', p);
          ring.querySelector('strong').textContent = mins;
        }
        return;
      }
      if (act === 'focus-pause') {
        const isPaused = S.kid.session.state === 'paused';
        const out = await api(`/api/child/focus/${S.kid.session.id}/${isPaused ? 'resume' : 'pause'}`, { method: 'POST', body: {} });
        S.kid.session = out.session;
        renderShell();
        toast(isPaused ? '继续了' : '先歇一会儿', '');
        return;
      }
      if (act === 'focus-end') {
        const out = await api(`/api/child/focus/${S.kid.session.id}/end`, { method: 'POST', body: {} });
        S.kid.session = null;
        toast(out.xiaoman?.text || '收工', 'good');
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'focus-mode') {
        S.kid.mode = el.dataset.mode;
        renderShell();
        toast(`切到「${S.kid.mode}」，随时可以喊停`, '');
        return;
      }
      if (act === 'nego-item') {
        const task = S.kid.overview.tasks.find((t) => t.status !== 'done') || S.kid.overview.tasks[0];
        if (!task) return toast('今天还没有可以讲价的任务', 'bad');
        const item = el.dataset.item;
        const fields = {
          '单项用时': '<input class="input" id="nego-value" type="number" value="5" min="-5" max="5" /><div class="tiny muted">只能在正负五分钟之间。</div>',
          '完成方式': '<input class="input" id="nego-value" value="换成口算" /><div class="tiny muted">比如口算换笔算、朗读换默读。</div>',
          '拆分粒度': '<input class="input" id="nego-value" type="number" value="2" min="2" max="3" /><div class="tiny muted">一项最多拆三段。</div>',
          '休息节奏': '<input class="input" id="nego-value" type="number" value="5" min="1" max="15" /><div class="tiny muted">歇几分钟再回来。</div>',
          '任务顺序': '<div class="tiny muted">任务卡上拖一下，或者按上下箭头，可以反复改。</div>'
        }[item] || '';
        openModal({
          title: `讲一讲：${item}`,
          sub: `${task.title} · 今天还剩 ${S.kid.rules?.quota?.left ?? 0} 次`,
          body: `<div class="stack">${fields}</div>`,
          footer: `<button class="btn btn-ghost" data-act="close-modal">再想想</button>
                   <button class="btn btn-primary" data-act="nego-save" data-id="${task.id}" data-item="${esc(item)}">告诉妈妈</button>`
        });
        return;
      }
      if (act === 'nego-save') {
        const item = el.dataset.item;
        const raw = document.getElementById('nego-value')?.value;
        const body = { item };
        if (item === '单项用时') body.minutes = Number(raw);
        else if (item === '完成方式') body.mode = raw;
        else if (item === '拆分粒度') body.segments = Number(raw);
        else if (item === '休息节奏') body.restMinutes = Number(raw);
        const out = await api(`/api/child/tasks/${el.dataset.id}/negotiate`, { method: 'POST', body });
        closeModal();
        toast(out.note, 'good');
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'free-redeem') {
        const out = await api('/api/child/free-quota/redeem', { method: 'POST', body: { kind: el.dataset.kind } });
        toast(out.note, 'good');
        await loadKid();
        renderShell();
        return;
      }
      if (act === 'reward-redeem') {
        try {
          const out = await api('/api/child/rewards/redeem', { method: 'POST', body: { rewardId: el.dataset.id } });
          S.kid.rewards = out;
          if (S.kid.overview) S.kid.overview.rewards = out;
          renderShell();
          if (out.active) openRewardPlayer(out.active);
          else toast('兑换好了', 'good');
        } catch (err) {
          toast(err.message || '兑换失败', 'bad');
          await loadKid();
          renderShell();
        }
        return;
      }
      if (act === 'reward-open') {
        openRewardPlayer(S.kid.rewards?.active);
        return;
      }
      if (act === 'reward-close') {
        closeRewardPlayer();
        return;
      }
      if (act === 'reward-option') {
        if (!rewardSession?.active || rewardSession.done) return;
        const rounds = rewardSession.active.reward.rounds || [];
        const round = rounds[rewardSession.step];
        if (!round) return;
        if (Number(el.dataset.index) === round.correct) {
          rewardSession.cheer = round.cheer;
          rewardSession.step += 1;
          if (rewardSession.step >= rounds.length) rewardSession.done = true;
        } else {
          rewardSession.cheer = '再想想，换个角度试试。';
          toast('再想想，不急', 'bad');
        }
        renderRewardModal();
        return;
      }
      if (act === 'reward-finish') {
        if (!rewardSession?.done) return;
        const activeId = rewardSession.active.id;
        const out = await api('/api/child/rewards/use', { method: 'POST', body: { id: activeId } });
        S.kid.rewards = out;
        if (S.kid.overview) S.kid.overview.rewards = out;
        closeRewardPlayer();
        renderShell();
        toast('收下啦，这是你自己挣来的', 'good');
        return;
      }
      if (act === 'chat-send') {
        const input = document.getElementById('chat-text');
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        await sendChat(text);
        return;
      }
      if (act === 'chat-quick') {
        const text = e.target.closest('[data-act="chat-quick"]')?.dataset.text || '';
        if (!text) return;
        S.kid.plusOpen = false;
        await sendChat(text);
        return;
      }
      if (act === 'chat-plus') {
        S.kid.plusOpen = !S.kid.plusOpen;
        renderShell();
        return;
      }
      if (act === 'chat-tip-close') {
        S.kid.tipClosed = true;
        renderShell();
        return;
      }
      if (act === 'chat-photo') {
        pickLocalImage({ targetId: 'chat-text', autoSend: true });
        return;
      }
      if (act === 'chat-voice') {
        startVoiceInput('chat-text', true);
        return;
      }
      if (act === 'zone-sim') {
        const signals = { ...S.kid.signals, ink: S.kid.signals.ink === 'true', plan: S.kid.signals.plan === 'true', activity: S.kid.signals.activity || null };
        const out = await api('/api/child/zone/signals', { method: 'POST', body: { signals } });
        S.kid.zone = await api('/api/child/zone');
        toast(`${out.zoneLabel} · ${out.decision}`, out.zone === 'study' ? 'good' : '');
        renderShell();
        return;
      }
    }

    /* ------------------------------ 家长端 ------------------------------ */
    if (S.user.role === 'parent') {
      if (act === 'feedback-submit') {
        const deviceId = document.getElementById('fb-device')?.value;
        const message = document.getElementById('fb-message')?.value.trim();
        if (!deviceId) return toast('先选择要反馈的设备', 'bad');
        if (!message) return toast('写一下设备出现的情况', 'bad');
        await api('/api/parent/device-feedback', { method: 'POST', body: { deviceId, message } });
        document.getElementById('fb-message').value = '';
        toast('已提交，运营会尽快跟进', 'good');
        return;
      }
      if (act === 'child-picker') {
        openModal({
          title: '切换孩子',
          sub: '选择要查看的孩子',
          body: `<div class="child-pick-list">
            ${(S.parent.children || []).map((c) => `
              <button class="child-pick-item ${c.id === S.parent.childId ? 'active' : ''}" data-act="switch-child" data-id="${c.id}">
                <span class="cp-avatar">${esc((c.name || '?')[0])}</span>
                <span class="cp-name">${esc(c.name)}</span>
                <span class="cp-grade">${c.grade} 年级</span>
                ${c.id === S.parent.childId ? '<span class="cp-cur">当前</span>' : '<span class="cp-go">›</span>'}
              </button>`).join('')}
          </div>`
        });
        return;
      }
      if (act === 'child-add') {
        openModal({
          title: '添加孩子',
          sub: '创建孩子的账号，孩子用这个账号登录孩子端，数据自动关联到你的家庭',
          body: `
          <div class="field"><label>孩子名字</label><input class="input" id="kid-name" placeholder="比如：小雨" /></div>
          <div class="field"><label>年级（1-12）</label><input class="input" id="kid-grade" type="number" min="1" max="12" value="1" /></div>
          <div class="field"><label>登录账号（3-24 位字母 / 数字 / 下划线）</label><input class="input" id="kid-user" placeholder="xiaoyu2" autocomplete="off" /></div>
          <div class="field"><label>密码（4-20 位，不含空格）</label><input class="input" id="kid-pin" type="password" autocomplete="new-password" /></div>`,
          footer: `<button class="btn btn-ghost" data-act="close-modal">再想想</button>
                   <button class="btn btn-primary" data-act="child-create">创建并关联</button>`
        });
        return;
      }
      if (act === 'child-create') {
        const name = document.getElementById('kid-name')?.value.trim();
        const grade = Number(document.getElementById('kid-grade')?.value);
        const username = document.getElementById('kid-user')?.value.trim();
        const pin = document.getElementById('kid-pin')?.value || '';
        try {
          await api('/api/auth/children', { method: 'POST', body: { name, grade, username, pin } });
          closeModal();
          await loadParent();
          toast(`${name} 已加入你的家庭，账号 ${username}，密码自己告诉孩子`, 'good');
          renderShell();
        } catch (e) {
          toast(e.message, 'bad');
        }
        return;
      }
      if (act === 'switch-child') {
        await loadParent(el.dataset.id);
        closeModal();
        renderShell();
        return;
      }
      if (act === 'hw-template') {
        document.getElementById('hw-text').value = el.dataset.text;
        S.parent.hwText = el.dataset.text;
        S.parent.hwMode = 'template';
        toast('已套用模板，点「拆成任务卡」就行', '');
        return;
      }
      if (act === 'hw-photo') {
        S.parent.hwMode = 'photo';
        pickLocalImage({ targetId: 'hw-text' });
        return;
      }
      if (act === 'hw-voice') {
        S.parent.hwMode = 'voice';
        startVoiceInput('hw-text');
        return;
      }
      if (act === 'notice-read') {
        await api(`/api/parent/notifications/${el.dataset.id}/read`, { method: 'POST', body: {} });
        await loadParent();
        renderShell();
        return;
      }
      if (act === 'device-bind-open') {
        const row = el.closest('.dev-card')?.querySelector('.dev-bind');
        if (row) row.hidden = !row.hidden;
        return;
      }
      if (act === 'device-bind') {
        const childId = el.closest('.dev-card')?.querySelector('.bind-select')?.value;
        if (!childId) return toast('先选一个孩子', 'bad');
        await api(`/api/parent/devices/${el.dataset.id}/bind-child`, { method: 'POST', body: { child_id: childId } });
        await loadParent();
        toast('设备已切换到这个孩子', 'good');
        renderShell();
        return;
      }
      if (act === 'device-upgrade') {
        const out = await api(`/api/parent/devices/${el.dataset.id}/upgrade`, { method: 'POST', body: {} });
        toast(out.note, 'good');
        return;
      }
      if (act === 'plan-pick') {
        S.parent.planPick = el.dataset.plan;
        renderShell();
        return;
      }
      if (act === 'sub-action') {
        const body = { action: el.dataset.action };
        if (el.dataset.action === 'renew') body.plan = S.parent.planPick || 'monthly';
        await api('/api/parent/subscription', { method: 'POST', body });
        await loadParent();
        toast(el.dataset.action === 'renew' ? '套餐已生效' : '订阅状态已更新', 'good');
        renderShell();
        return;
      }
      if (act === 'rule-toggle') {
        await api(`/api/parent/rules/${el.dataset.id}`, {
          method: 'PUT', body: { enabled: Number(el.dataset.enabled) }
        });
        await loadParent();
        toast(el.dataset.enabled === '1' ? '规则已重新启用' : '规则已撤销，设备不会再执行', 'good');
        renderShell();
        return;
      }
      if (act === 'reply') {
        const out = await api(`/api/parent/objections/${el.dataset.id}/reply`, { method: 'POST', body: { action: el.dataset.action } });
        toast(`孩子端会收到：${out.childText}`, 'good');
        await loadParent();
        renderShell();
        return;
      }
      if (act === 'hw-fill') {
        document.getElementById('hw-text').value = el.dataset.text;
        S.parent.hwText = el.dataset.text;
        return;
      }
      if (act === 'hw-correct-voice') {
        startVoiceInput('correct-text');
        return;
      }
      if (act === 'hw-correct-photo') {
        pickLocalImage({ targetId: 'correct-text' });
        return;
      }
      if (act === 'hw-correct') {
        const text = document.getElementById('correct-text')?.value.trim() || '';
        if (!text) return toast('先把孩子的答案放进来', 'bad');
        await runCorrection(text);
        return;
      }
      if (act === 'hw-parse') {
        const text = document.getElementById('hw-text').value.trim();
        if (!text) return toast('先写一句', 'bad');
        S.parent.hwText = text;
        S.parent.parse = await api('/api/parent/homework/parse', { method: 'POST', body: { child_id: S.parent.childId, text, mode: S.parent.hwMode || 'text' } });
        renderShell();
        return;
      }
      if (act === 'hw-commit') {
        const out = await api('/api/parent/homework/commit', {
          method: 'POST', body: { child_id: S.parent.childId, tasks: S.parent.parse.tasks, mode: S.parent.hwMode || 'text' }
        });
        S.parent.parse = null;
        S.parent.hwText = '';
        await loadParent();
        toast(`录入了 ${out.added} 项，总共约 ${out.totalMinutes} 分钟`, 'good');
        renderShell();
        return;
      }
      if (act === 'save-rule') {
        const body = {
          start_time: document.getElementById('rule-start').value,
          end_time: document.getElementById('rule-end').value,
          max_single_minutes: Number(document.getElementById('rule-single').value),
          break_minutes: Number(document.getElementById('rule-break').value),
          sleep_at: document.getElementById('rule-sleep').value
        };
        await api(`/api/parent/rules/${el.dataset.id}`, { method: 'PUT', body });
        await loadParent();
        toast('规则已保存，设备端已生效', 'good');
        renderShell();
        return;
      }
      if (act === 'consent') {
        await api('/api/parent/consent', { method: 'POST', body: { child_id: S.parent.childId } });
        toast('已记录监护人单独同意', 'good');
        return;
      }
      if (act === 'wipe') {
        openModal({
          title: '清空这个孩子的历史数据？',
          sub: '只清结构化指标，私人区本来就没有内容',
          body: `<div class="notice danger">会清掉坐姿采样、专注记录、错题、对话与三区区段。任务清单保留。这个操作不可撤销。</div>`,
          footer: `<button class="btn btn-ghost" data-act="close-modal">算了</button>
                   <button class="btn btn-danger" data-act="wipe-confirm" data-id="${el.dataset.id}">确认清空</button>`
        });
        return;
      }
      if (act === 'wipe-confirm') {
        const out = await api(`/api/parent/devices/${el.dataset.id}/wipe`, { method: 'POST', body: { child_id: S.parent.childId } });
        closeModal();
        toast(`已清空 ${Object.values(out.counts).reduce((a, b) => a + b, 0)} 条记录`, 'good');
        await loadParent();
        renderShell();
        return;
      }
    }

    /* ------------------------------ 管理端 ------------------------------ */
    if (S.user.role === 'admin') {
      if (act === 'fam-open') {
        S.admin.familyId = el.dataset.id;
        S.admin.famView = 'detail';
        renderShell();
        return;
      }
      if (act === 'fam-new-open') {
        openModal({
          title: '新建家庭',
          sub: '建立后可在家庭详情里添加家长与孩子账号。',
          body: `
            <input class="input" id="fam-name" placeholder="家庭名称，例如：陈家" />
            <div class="row" style="gap:8px;margin-top:8px">
              <input class="input" id="fam-code" placeholder="编号（可留空）" />
              <input class="input" id="fam-city" placeholder="城市（可留空）" />
            </div>`,
          footer: `<button class="btn btn-primary" data-act="fam-create">建立家庭</button>`
        });
        return;
      }
      if (act === 'fam-view') {
        S.admin.famView = el.dataset.view || 'list';
        renderShell();
        return;
      }
      if (act === 'dev-open') {
        S.admin.devFamilyId = el.dataset.id;
        S.admin.devView = 'detail';
        S.admin.devFilter = 'all';
        renderShell();
        return;
      }
      if (act === 'dev-back') {
        S.admin.devView = 'list';
        S.admin.devFamilyId = null;
        renderShell();
        return;
      }
      if (act === 'dev-new-open') {
        const fam = (S.admin.families || []).find((x) => x.id === S.admin.devFamilyId);
        const roomCats = (S.admin.data?.categories || []).filter((c) => c.key !== 'terminal');
        openModal({
          title: '新建设备',
          sub: `归属家庭「${fam?.name || '当前家庭'}」。设备按类型自动编号命名，创建后默认已激活。学习终端单选孩子；房间部件可多选孩子批量创建。`,
          body: `
            <div class="field">
              <label>设备类型</label>
              <select class="select" id="dev-type" data-act="dev-type">
                <option value="terminal">学习终端</option>
                ${roomCats.map((c) => `<option value="${c.key}">${esc(c.label)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>归属孩子（点击选择，可单选 / 多选）</label>
              <div class="chip-row" id="dev-children" style="margin-top:4px">
                ${(fam?.children || []).map((c) => `<button class="chip-btn child-pick" data-act="child-pick" data-child="${c.id}">${esc(c.name)}</button>`).join('') || '<span class="tiny muted">这个家庭还没有孩子。</span>'}
              </div>
            </div>`,
          footer: `<button class="btn btn-primary" data-act="device-create">创建设备</button>`
        });
        return;
      }
      if (act === 'child-pick') {
        const typeEl = document.getElementById('dev-type');
        const wrap = el.closest('[data-mode]');
        const single = (typeEl && typeEl.value === 'terminal') || wrap?.dataset.mode === 'single';
        if (single) {
          el.parentElement.querySelectorAll('.child-pick').forEach((b) => b.classList.remove('active'));
        }
        el.classList.toggle('active');
        return;
      }
      if (act === 'dev-filter') {
        S.admin.devFilter = el.dataset.key || 'all';
        renderShell();
        return;
      }
      if (act === 'alert-filter') {
        S.admin.alertFilter = el.dataset.key || 'all';
        renderShell();
        return;
      }
      if (act === 'ticket-filter') {
        S.admin.ticketFilter = el.dataset.key || 'all';
        renderShell();
        return;
      }
      if (act === 'fam-create') {
        const name = document.getElementById('fam-name')?.value.trim();
        const code = document.getElementById('fam-code')?.value.trim();
        const city = document.getElementById('fam-city')?.value.trim();
        if (!name) return toast('先填家庭名称', 'bad');
        const out = await api('/api/admin/families', { method: 'POST', body: { name, code, city } });
        S.admin.familyId = out.family.id;
        S.admin.famView = 'list';
        closeModal();
        await loadAdmin(); renderShell(); toast('家庭已建立', 'good'); return;
      }
      if (act === 'acc-new-open') {
        openModal({
          title: '新建账号',
          sub: '家长默认可以管理这个家庭里的全部孩子，无需手动互联。',
          body: `
            <div class="row" style="gap:8px">
              <select class="input" id="acc-role" style="width:110px"><option value="child">孩子</option><option value="parent">家长</option></select>
              <input class="input" id="acc-grade" placeholder="年级" type="number" style="width:90px" />
            </div>
            <input class="input" id="acc-name" placeholder="姓名" style="margin-top:8px" />
            <input class="input" id="acc-username" placeholder="账号" style="margin-top:8px" />
            <input class="input" id="acc-pin" placeholder="密码 4-20 位" maxlength="20" style="margin-top:8px" />`,
          footer: `<button class="btn btn-primary" data-act="acc-create">建账号</button>`
        });
        return;
      }
      if (act === 'acc-create') {
        const body = {
          familyId: S.admin.familyId,
          role: document.getElementById('acc-role')?.value,
          name: document.getElementById('acc-name')?.value.trim(),
          username: document.getElementById('acc-username')?.value.trim(),
          pin: document.getElementById('acc-pin')?.value.trim(),
          grade: Number(document.getElementById('acc-grade')?.value || 1)
        };
        await api('/api/admin/accounts', { method: 'POST', body });
        closeModal();
        await loadAdmin(); renderShell(); toast('账号已建立', 'good'); return;
      }
      if (act === 'fam-link' || act === 'fam-unlink') {
        await api(`/api/admin/parent-child/${act === 'fam-link' ? 'link' : 'unlink'}`, {
          method: 'POST', body: { parentId: el.dataset.parent, childId: el.dataset.child }
        });
        await loadAdmin(); renderShell(); toast(act === 'fam-link' ? '已建立管理关系' : '已解除管理关系', 'good'); return;
      }
      if (act === 'plan-new' || act === 'plan-edit') {
        const plan = act === 'plan-edit' ? (S.admin.subscriptions?.plans || []).find((p) => p.id === el.dataset.id) : null;
        S.admin.planEditId = plan?.id || null;
        openModal({
          title: plan ? '编辑套餐' : '新建套餐',
          sub: plan ? `${plan.name} · 改价即时生效，不影响已生效订阅` : '保存后立即在家长端上架',
          body: `
            <div class="stack">
              <div class="field"><label>套餐名称</label><input class="input" id="pl-name" value="${esc(plan?.name || '')}" placeholder="例如：尊享版" /></div>
              <div class="field"><label>价格（¥）</label><input class="input" id="pl-price" type="number" min="1" value="${plan?.price || ''}" placeholder="39" /></div>
              <div class="field"><label>周期（月，12 就是年付）</label><input class="input" id="pl-months" type="number" min="1" max="36" value="${plan?.months || 1}" /></div>
              <div class="field"><label>权益说明</label><input class="input" id="pl-desc" value="${esc(plan?.description || '')}" placeholder="写给孩子家长看的说明，可留空" /></div>
            </div>`,
          footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                   <button class="btn btn-primary" data-act="plan-save">${plan ? '保存修改' : '创建并上架'}</button>`
        });
        return;
      }
      if (act === 'plan-save') {
        const body = {
          name: document.getElementById('pl-name')?.value.trim(),
          price: Number(document.getElementById('pl-price')?.value || 0),
          months: Number(document.getElementById('pl-months')?.value || 1),
          description: document.getElementById('pl-desc')?.value.trim() || ''
        };
        if (!body.name) return toast('先填套餐名称', 'bad');
        if (!body.price) return toast('价格要大于 0', 'bad');
        if (S.admin.planEditId) {
          await api(`/api/admin/plans/${S.admin.planEditId}/update`, { method: 'POST', body });
        } else {
          await api('/api/admin/plans', { method: 'POST', body });
        }
        closeModal();
        await loadAdmin(); renderShell();
        toast(S.admin.planEditId ? '套餐已更新，家长端即时生效' : '套餐已创建并上架', 'good');
        S.admin.planEditId = null;
        return;
      }
      if (act === 'plan-toggle') {
        await api(`/api/admin/plans/${el.dataset.id}/status`, { method: 'POST', body: { status: el.dataset.status } });
        await loadAdmin(); renderShell();
        toast(el.dataset.status === 'off' ? '套餐已下架，家长端不再展示' : '套餐已重新上架', 'good');
        return;
      }
      if (act === 'order-reset') {
        S.admin.orderFilters = { q: '', family: '', device: '', item: '', status: '' };
        renderShell();
        return;
      }
      if (act === 'sub-refund') {
        await api(`/api/admin/subscriptions/${el.dataset.id}/refund`, { method: 'POST', body: {} });
        await loadAdmin(); renderShell(); toast('退款已处理，安全功能不受影响', 'good'); return;
      }
      if (act === 'device-del') {
        openModal({
          title: '删除设备',
          sub: `确定删除「${el.dataset.name}」吗？相关告警记录会一并清除，家庭内编号自动重排。`,
          body: '<div class="muted small">此操作不可恢复。</div>',
          footer: `<button class="btn btn-primary" data-act="device-del-confirm" data-id="${el.dataset.id}" data-category="${el.dataset.category}">确认删除</button>`
        });
        return;
      }
      if (act === 'device-del-confirm') {
        const base = el.dataset.category === 'room' ? '/api/admin/room-devices' : '/api/admin/devices';
        await api(`${base}/${el.dataset.id}`, { method: 'DELETE' });
        closeModal();
        await loadAdmin(); renderShell(); toast('设备已删除，编号已重排', 'good');
        return;
      }
      if (act === 'rep-filter') {
        S.admin.repFilter = el.dataset.status;
        renderShell();
        return;
      }
      if (act === 'repairer-new') {
        openModal({
          title: '新增维修人员',
          sub: '登记维修团队成员，派发设备工单时可指派给他们',
          body: repairerFormFields(),
          footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                   <button class="btn btn-primary" data-act="repairer-create">登记</button>`
        });
        return;
      }
      if (act === 'repairer-create') {
        const body = readRepairerForm();
        await api('/api/admin/repairers', { method: 'POST', body });
        closeModal();
        await loadAdmin(); renderShell(); toast(`${body.name} 已加入维修台账`, 'good');
        return;
      }
      if (act === 'repairer-edit') {
        const rp = (S.admin.repairers || []).find((x) => x.id === el.dataset.id);
        if (!rp) return;
        openModal({
          title: '编辑维修人员',
          sub: rp.name,
          body: repairerFormFields(rp),
          footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                   <button class="btn btn-primary" data-act="repairer-save" data-id="${rp.id}">保存</button>`
        });
        return;
      }
      if (act === 'repairer-save') {
        const body = readRepairerForm();
        await api(`/api/admin/repairers/${el.dataset.id}`, { method: 'PUT', body });
        closeModal();
        await loadAdmin(); renderShell(); toast('维修人员信息已更新', 'good');
        return;
      }
      if (act === 'repairer-del') {
        openModal({
          title: '删除维修人员',
          sub: `确定从台账中删除「${el.dataset.name}」吗？`,
          body: '<div class="muted small">仅删除台账记录，已派发的工单不受影响。</div>',
          footer: `<button class="btn btn-ghost" data-act="close-modal">再想想</button>
                   <button class="btn btn-primary" data-act="repairer-del-confirm" data-id="${el.dataset.id}">确认删除</button>`
        });
        return;
      }
      if (act === 'repairer-del-confirm') {
        await api(`/api/admin/repairers/${el.dataset.id}`, { method: 'DELETE' });
        closeModal();
        await loadAdmin(); renderShell(); toast('已从维修台账删除', 'good');
        return;
      }
      if (act === 'repair-report-status') {
        await api(`/api/admin/repairer-reports/${el.dataset.id}/status`, { method: 'POST', body: { status: el.dataset.status } });
        await loadAdmin(); renderShell(); toast('上报状态已更新', 'good');
        return;
      }
      if (act === 'repair-report-del') {
        openModal({
          title: '删除上报',
          sub: `确定删除「${el.dataset.title || '这条上报'}」吗？`,
          body: '<div class="muted small">此操作不可恢复。</div>',
          footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                   <button class="btn btn-primary" data-act="repair-report-del-confirm" data-id="${el.dataset.id}">确认删除</button>`
        });
        return;
      }
      if (act === 'repair-report-del-confirm') {
        await api(`/api/admin/repairer-reports/${el.dataset.id}`, { method: 'DELETE' });
        closeModal();
        await loadAdmin(); renderShell(); toast('上报已删除', 'good');
        return;
      }
      if (act === 'repairer-filter') {
        S.repairer.filter = el.dataset.status;
        renderShell();
        return;
      }
      if (act === 'repairer-take') {
        await api(`/api/repairer/tickets/${el.dataset.id}/status`, { method: 'POST', body: { status: 'processing' } });
        await loadRepairer(); renderShell(); toast('已接单，开始处理', 'good');
        return;
      }
      if (act === 'repairer-done') {
        await api(`/api/repairer/tickets/${el.dataset.id}/status`, { method: 'POST', body: { status: 'resolved' } });
        await loadRepairer(); renderShell(); toast('工单已完成', 'good');
        return;
      }
      if (act === 'repairer-reply') {
        openModal({
          title: '写维修记录',
          sub: el.dataset.title || '设备维修工单',
          body: `<div class="field"><label>维修记录</label><textarea class="input" id="reply-body" rows="4" placeholder="故障原因、处理过程、更换的部件等"></textarea></div>`,
          footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                   <button class="btn btn-primary" data-act="repairer-reply-save" data-id="${el.dataset.id}">提交记录</button>`
        });
        return;
      }
      if (act === 'repairer-reply-save') {
        const body = document.getElementById('reply-body')?.value.trim() || '';
        if (!body) return toast('要填写维修记录内容', 'bad');
        await api(`/api/repairer/tickets/${el.dataset.id}/reply`, { method: 'POST', body: { body } });
        closeModal();
        await loadRepairer(); renderShell(); toast('维修记录已提交', 'good');
        return;
      }
      if (act === 'repairer-report-new') {
        pickRepairImage((dataUrl) => {
          S.repairer.draftImage = dataUrl;
          openModal({
            title: '拍照上报',
            sub: '图片已自动压缩，提交后上报到管理后台',
            body: `<img src="${dataUrl}" alt="" style="width:100%;border-radius:8px;margin-bottom:10px" />
              <div class="field"><label>标题</label><input class="input" id="report-title" placeholder="比如：机械臂关节异响" /></div>
              <div class="field"><label>说明</label><textarea class="input" id="report-body" rows="3" placeholder="现场情况、需要的支持等"></textarea></div>`,
            footer: `<button class="btn btn-ghost" data-act="close-modal">取消</button>
                     <button class="btn btn-primary" data-act="repairer-report-save">上报</button>`
          });
        });
        return;
      }
      if (act === 'repairer-report-save') {
        const title = document.getElementById('report-title')?.value.trim() || '';
        const body = document.getElementById('report-body')?.value.trim() || '';
        await api('/api/repairer/reports', { method: 'POST', body: { title, body, image: S.repairer.draftImage } });
        S.repairer.draftImage = null;
        closeModal();
        await loadRepairer(); renderShell(); toast('已上报到管理后台', 'good');
        return;
      }
      if (act === 'rebind-open') {
        const fam = (S.admin.families || []).find((x) => x.id === S.admin.devFamilyId);
        const single = el.dataset.category === 'terminal';
        openModal({
          title: '换绑孩子',
          sub: single
            ? '学习终端与孩子一对一，只能选择一个孩子。'
            : '部件可绑定一个或多个孩子，归属列会显示全部孩子名。',
          body: `
            <div class="chip-row" id="rebind-children" data-mode="${single ? 'single' : 'multi'}" style="margin-top:4px">
              ${(fam?.children || []).map((c) => `<button class="chip-btn child-pick" data-act="child-pick" data-child="${c.id}">${esc(c.name)}</button>`).join('') || '<span class="tiny muted">这个家庭还没有孩子。</span>'}
            </div>`,
          footer: `<button class="btn btn-primary" data-act="rebind-confirm" data-id="${el.dataset.id}" data-category="${el.dataset.category}">确认换绑</button>`
        });
        return;
      }
      if (act === 'rebind-confirm') {
        const picked = [...document.querySelectorAll('#rebind-children .child-pick.active')].map((b) => b.dataset.child);
        if (!picked.length) return toast('先选择孩子', 'bad');
        const deviceId = el.dataset.id;
        if (el.dataset.category === 'room') {
          await api(`/api/admin/room-devices/${deviceId}/rebind`, { method: 'POST', body: { childIds: picked } });
        } else {
          await api(`/api/admin/devices/${deviceId}/rebind`, { method: 'POST', body: { childId: picked[0] } });
        }
        closeModal();
        await loadAdmin(); renderShell();
        toast(el.dataset.category === 'room' && picked.length > 1 ? `已绑定 ${picked.length} 个孩子` : '已换绑', 'good');
        return;
      }
      if (act === 'device-create') {
        const type = document.getElementById('dev-type')?.value || 'terminal';
        const picked = [...document.querySelectorAll('#dev-children .child-pick.active')].map((b) => b.dataset.child);
        if (!picked.length) return toast('先选择归属孩子', 'bad');
        if (type === 'terminal') {
          await api('/api/admin/devices', { method: 'POST', body: {
            familyId: S.admin.devFamilyId || null,
            childId: picked[0]
          }});
          closeModal();
          await loadAdmin(); renderShell(); toast('学习终端已创建，默认已激活', 'good'); return;
        }
        const out = await api('/api/admin/room-devices', { method: 'POST', body: {
          kind: type, childIds: picked
        }});
        closeModal();
        await loadAdmin(); renderShell();
        toast(out.created ? `已创建 ${out.created} 台部件，默认已激活` : '创建失败', out.created ? 'good' : 'bad');
        return;
      }
      if (act === 'pin-reset') {
        openModal({
          title: '重置密码', sub: '新密码 4-20 位，重置后立即生效',
          body: '<input class="input" id="reset-pin" placeholder="新密码" maxlength="20" />',
          footer: `<button class="btn btn-primary" data-act="pin-save" data-id="${el.dataset.id}">保存</button>`
        });
        return;
      }
      if (act === 'pin-save') {
        const pin = document.getElementById('reset-pin')?.value.trim();
        if (!pin || pin.length < 4 || pin.length > 20) return toast('密码要 4-20 位', 'bad');
        await api(`/api/admin/accounts/${el.dataset.id}/pin`, { method: 'POST', body: { pin } });
        closeModal(); toast('密码已重置', 'good'); return;
      }

      if (act === 'alert-dispatch') {
        const a = (S.admin.data?.alerts || []).find((x) => x.id === el.dataset.id);
        if (!a) return;
        const cats = S.admin.data?.categories || [];
        const deviceLabel = a.kind ? `${cats.find((c) => c.key === a.kind)?.label || a.kind}` : '学习终端';
        const repairers = (S.admin.repairers || []).filter((r) => r.status === 'active');
        openModal({
          title: '派发工单',
          sub: `归属家庭：${a.family} · 反馈设备：${deviceLabel}`,
          body: `
            <div class="field">
              <label>工单标题</label>
              <input class="input" id="dt-title" placeholder="简要概括，例如：机械臂无法归位" />
            </div>
            <div class="field">
              <label>问题现象与处理要求</label>
              <textarea class="textarea" id="dt-body" rows="3" placeholder="描述设备出现的现象、发生的场景和处理要求"></textarea>
            </div>
            <div class="field">
              <label>维修人员</label>
              <select class="select" id="dt-assign">
                <option value="" selected disabled>选择维修人员</option>
                ${repairers.map((r) => `<option value="${esc(r.id)}" data-name="${esc(r.name)}">${esc(r.name)}${r.specialty ? `（${esc(r.specialty)}）` : ''}</option>`).join('') || '<option value="" disabled>暂无可派单的在岗维修人员</option>'}
              </select>
            </div>`,
          footer: `<button class="btn btn-primary" data-act="alert-dispatch-confirm" data-id="${a.id}">创建并派发</button>`
        });
        return;
      }
      if (act === 'alert-dispatch-confirm') {
        const a = (S.admin.data?.alerts || []).find((x) => x.id === el.dataset.id);
        if (!a) return;
        const title = document.getElementById('dt-title')?.value.trim();
        const sel = document.getElementById('dt-assign');
        const repairerId = sel?.value;
        const assignee = sel?.selectedOptions?.[0]?.dataset.name || '';
        if (!title) return toast('给工单写个标题', 'bad');
        if (!repairerId) return toast('选择维修人员', 'bad');
        await api('/api/admin/tickets', { method: 'POST', body: {
          title, body: document.getElementById('dt-body')?.value.trim(),
          familyId: a.familyId, deviceId: a.device_id, kind: a.kind, repairerId, assignee
        }});
        await api(`/api/admin/alerts/${a.id}/ack`, { method: 'POST', body: {} });
        closeModal();
        await loadAdmin(); renderShell(); toast(`工单已创建并派发给 ${assignee}`, 'good');
        return;
      }
    }
  } catch (err) {
    toast(err.message || '出错了', 'bad');
  }
});

let draggedTaskId = null;
document.addEventListener('dragstart', (e) => {
  if (S.user?.role !== 'child') return;
  const card = e.target.closest('[data-task-id]');
  if (!card) return;
  draggedTaskId = card.dataset.taskId;
  card.classList.add('dragging');
});
document.addEventListener('dragover', (e) => {
  if (!draggedTaskId || S.user?.role !== 'child') return;
  if (e.target.closest('[data-task-id]')) e.preventDefault();
});
document.addEventListener('drop', async (e) => {
  if (!draggedTaskId || S.user?.role !== 'child') return;
  const card = e.target.closest('[data-task-id]');
  if (!card || card.dataset.taskId === draggedTaskId) return;
  e.preventDefault();
  try {
    const tasks = [...S.kid.overview.tasks].sort((a, b) => a.order_index - b.order_index);
    const from = tasks.findIndex((t) => t.id === draggedTaskId);
    const to = tasks.findIndex((t) => t.id === card.dataset.taskId);
    if (from < 0 || to < 0) return;
    const [moved] = tasks.splice(from, 1);
    tasks.splice(to, 0, moved);
    await api('/api/child/tasks/reorder', { method: 'POST', body: { ids: tasks.map((t) => t.id) } });
    await loadKid();
    renderShell();
    toast('顺序按你的来了，可以反复改', 'good');
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    draggedTaskId = null;
  }
});

document.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.target.id === 'chat-text') {
      e.preventDefault();
      const text = e.target.value.trim();
      if (!text) return;
      e.target.value = '';
      await sendChat(text);
    }
    if (e.target.id === 'login-pin' || e.target.id === 'login-user') {
      e.preventDefault();
      await doLogin(document.getElementById('login-user').value.trim(), document.getElementById('login-pin').value.trim());
    }
  }
});

/* ------------------------------ 孩子端动作细节 ------------------------------ */
async function sendChat(text, source = 'text') {
  const out = await api('/api/child/chat', { method: 'POST', body: { text, source } });
  const now = new Date().toISOString();
  S.kid.chat.push({ id: 'tmp1', role: 'child', text, ts: now });
  S.kid.chat.push({ id: 'tmp2', role: 'xiaoman', text: out.reply.text, ts: now });
  S.kid.chatView = S.kid.chatView || [];
  S.kid.chatView.push({ id: 'tmp1', role: 'child', text, ts: now });
  S.kid.chatView.push({ id: 'tmp2', role: 'xiaoman', text: out.reply.text, ts: now });
  S.kid.lastReply = out;
  if (out.llm?.enabled && out.safety?.ok !== false) toast('这次由大模型讲解', 'good');
  if (out.zone === 'private') {
    S.kid.zone = await api('/api/child/zone');
    await loadKid();
    renderShell();
    toast('好，这里只属于你，不记录内容', 'good');
    return;
  }
  renderShell();
  requestAnimationFrame(() => {
    const list = document.getElementById('chat-list');
    if (list) {
      list.scrollTop = list.scrollHeight;
      list.closest('.mine-card')?.scrollIntoView({ block: 'nearest' });
    }
    const input = document.getElementById('chat-text');
    if (input) input.focus();
  });
  if (out.analysis) {
    openModal({
      title: '完整解析',
      sub: '给了答案，但接着要重做一遍',
      body: `<div class="stack">
        <div class="small"><b>题目</b>：${esc(out.analysis.question)}</div>
        <div class="small"><b>答案</b>：${esc(out.analysis.answer)}</div>
        <div class="stack" style="gap:6px">${out.analysis.steps.map((s, i) => `<div class="sentence"><b>${i + 1}</b><span>${esc(s)}</span></div>`).join('')}</div>
        <div class="notice warn">看完请你重做一遍。做对才算过。</div>
      </div>`
    });
  }
}

async function runCorrection(text, source = 'text') {
  const out = await api('/api/parent/homework/correct', {
    method: 'POST', body: { child_id: S.parent.childId, text, source }
  });
  S.parent.correctText = '';
  await loadParent();
  renderShell();
  const wrong = (out.correction?.items || []).filter((i) => !i.correct).length;
  toast(out.fallback ? '模型未接入，已生成待核对清单' : `批改好了，${wrong} 项需要订正`, out.fallback ? '' : 'good');
}

async function showHint(taskId) {
  const out = await api(`/api/child/tasks/${taskId}/hint`, { method: 'POST', body: {} });
  const hint = out.hint;
  openModal({
    title: hint.title,
    sub: hint.kp ? `知识点：${esc(hint.kp.name)}` : '',
    body: `<div class="stack">
      <div class="small" style="line-height:1.9">${esc(hint.body)}</div>
      ${hint.variant ? `<div class="notice"><b>换一道：</b>${esc(hint.variant.stem)}</div>` : ''}
      ${hint.step ? `<div class="notice warn"><b>只讲这一步：</b>${esc(hint.step.text)}<br/><span class="tiny">前后步骤都不讲，其余你自己写。</span></div>` : ''}
      <div class="tiny muted">${esc(out.note)}</div>
    </div>`,
    footer: `<button class="btn btn-ghost" data-act="close-modal">知道了</button>
      ${out.nextLevel ? `<button class="btn btn-primary" data-act="hint-next" data-id="${taskId}">再近一点（第 ${out.nextLevel} 级）</button>` : ''}`
  });
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act="hint-next"]');
  if (!el) return;
  closeModal();
  await showHint(el.dataset.id);
});

/* ------------------------------- 启动 ------------------------------- */
boot();
