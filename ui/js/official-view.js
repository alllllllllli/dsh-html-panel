/* =====================================================================
 * 1.2.0：中栏官方会话视图（同源 iframe + CSS 去壳）
 *
 * 侦察已实测（见 ui-official-probe/report.md）：
 *   1) 官方 Web GUI **没有 URL 深链**；会话选择存在 localStorage["dsh.sessions.current"]。
 *      同源外层写这个键 + 重载 iframe = 等效切会话（官方标题随之变化）。
 *   2) 认证后的 "/" 无 X-Frame-Options、无 CSP frame-ancestors → 可被**同源** iframe 加载。
 *   3) 外壳类名是 CSS module 哈希 → 只能用后缀 / 稳定 data 属性匹配。
 *      去壳**不能改** frame 的 grid-template-columns（React 行内 style；改模板中栏会缩到 ~560px）：
 *      隐藏侧栏列后它的轨道还在，用负 margin + 加宽把空轨道推到 iframe 视口外，
 *      drift 从 gridTemplateColumns 首段实读（抽屉态归 0）。
 *
 * ponytail: 去壳依赖官方 CSS module 后缀（_frame/_sidebarCol/_centerCol/_rightbarCol 等），
 *   官方升级会碎。选择器全部集中在 OFFICIAL_SHELL 一处，drift 用实读兜底；
 *   碎了不会白屏：骨架找不到 → 8 秒超时 → 回退自绘对话流并写明原因 + 可重试。
 * ===================================================================== */
const OFFICIAL_SHELL = {
  styleId: 'dshhp-shell-css',
  hide: [
    '[class*="_sidebarCol"]',
    '[class*="_drawerMask"]',
    '[class*="_rightbarCol"]',
    '[class*="_leadingSeat"]',
    '[data-shell-leading]',
    '[data-sidebar-toggle]'
  ],
  frame: '[class*="_frame"]',
  center: '[class*="_centerCol"]',
  sidebar: '[class*="_sidebarCol"]',
  scroll: '[data-conversation-scroll]',
  root: '[data-slot="root"]'
};
const OFFICIAL_HIDE_CSS = OFFICIAL_SHELL.hide.map(function (sel) { return sel + '{display:none !important}'; }).join('\n');
const OFFICIAL_READY_TIMEOUT_MS = 8000;    // 官方骨架出现的最长等待（首次加载；超时 = 降级）
const OFFICIAL_REBUILD_TIMEOUT_MS = 25000; // 离开页面销毁后重建：给足冷启动窗口，别把重建误判成降级
const OFFICIAL_ALIGN_TIMEOUT_MS = 25000;   // 首次加载自动定位会话：冷启动官方要 8~10 秒才挂上会话，给足
const OFFICIAL_SWITCH_TIMEOUT_MS = 12000;  // 切会话：等 iframe 重新加载 + 骨架就绪
const OFFICIAL_WATCH_MS = 1200;            // live 期间复检 drift（官方抽屉开合会变轨道宽）
const OFFICIAL_SESSION_KEY = 'dsh.sessions.current';
/**
 * 桌面壳是否支持在 iframe 里跑官方 App —— **不支持**（2026-11-29 真机 diag + app.asar 判定）：
 *  · `dsh-app://app/` 的协议处理器只把静态 `dsh-web-frontend/dist` 的 HTML 原样返回（没有 __DSH_BOOT__）；
 *  · 桌面版的 boot 图由 Electron preload 暴露的 `dshDesktopBoot.ready()` 经 IPC 取，preload 只在主框架跑；
 *  · 结果：iframe 里 `dshDesktopBoot` / `__DSH_BOOT__` 都没有 → 前端 entry.run(undefined) → React 不 bootstrap，
 *    实测 readyState=complete、title 仍是静态「DeepSeek Harness」、#root 只有 5 个节点、25 秒无骨架。
 * 网页（http/https）版由 Host 的 index tap 把 `globalThis.__DSH_BOOT__` 直接注进 HTML，iframe 可用。
 * ponytail: 桌面壳以后若给子框架注入 boot（preload in subframes），把这里改成支持即可。
 */
function officialProtocolSupported(protocol) {
  return String(protocol) === 'http:' || String(protocol) === 'https:';
}
function officialProtocolSupportsIframe() {
  return officialProtocolSupported(location.protocol);
}
function officialUnsupportedReason() {
  return '桌面壳（' + String(location.protocol) + '）不支持内嵌官方视图：官方 boot 由 Electron preload 只在主框架注入，iframe 里 React 不会启动 —— 已用自绘视图渲染（Markdown、输入框可用）';
}

function officialFrame() { return $('#officialFrame'); }
function officialDoc() {
  const frame = officialFrame();
  if (!frame) return null;
  try { return frame.contentDocument || null; } catch (error) { return null; }
}
function officialFrameEl(doc) { return doc ? doc.querySelector(OFFICIAL_SHELL.frame) : null; }
/** 官方会话滚动区（iframe 内）；拿不到返回 null。 */
function officialScrollEl() {
  const doc = officialDoc();
  if (!doc) return null;
  const el = doc.querySelector(OFFICIAL_SHELL.scroll);
  return el || null;
}
/** 中栏当前真的在显示官方视图（live + 大管家页 + 对话 tab）。 */
function officialViewVisible() {
  return !!(state.official && state.official.mode === 'live' && state.page === 'butler' &&
    RESTORE_DOM.currentTab() === 'dialogue');
}
function officialDocTitle() {
  const doc = officialDoc();
  return doc && typeof doc.title === 'string' ? doc.title : '';
}
/**
 * 面板页实际 origin 在真机 Electron 里是自定义安全协议（实测 dsh-app://app），不是 http(s)。
 * 不能再按协议白名单挡；也不能只比 location.origin —— 老内核自定义协议 origin 可能是
 * 字符串 "null"，那样永远不同源。这里把 origin 归一成 key：origin 可用用 origin，
 * 否则退回「协议 + // + host」，两边都用同一口径比较。
 */
function officialOriginKey(loc) {
  try {
    const origin = loc && typeof loc.origin === 'string' ? loc.origin : '';
    if (origin !== '' && origin !== 'null') return origin;
    return String((loc && loc.protocol) || '') + '//' + String((loc && loc.host) || '');
  } catch (error) { return ''; }
}
function officialFrameUrl() {
  try { return new URL('/', location.href).href; } catch (error) { return '/'; }
}
function officialSameOrigin(url) {
  try {
    const key = officialOriginKey(location);
    if (key === '' || key === '//') return false;
    return officialOriginKey(new URL(url, location.href)) === key;
  } catch (error) { return false; }
}
/** 官方底部输入栏是否已经渲染出来（去壳只藏 sidebar/rightbar，绝不藏 composer）。 */
function officialComposerEl() {
  const doc = officialDoc();
  if (!doc) return null;
  return doc.querySelector('[data-composer-input]');
}
/** 官方输入栏的实际 rect（宽/高/top + iframe 视口高）：判「在不在可视区内」。 */
function officialComposerRect() {
  const el = officialComposerEl();
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  try {
    const rect = el.getBoundingClientRect();
    const doc = el.ownerDocument;
    const view = doc && doc.defaultView ? doc.defaultView : null;
    return {
      w: Math.round(rect.width), h: Math.round(rect.height),
      top: Math.round(rect.top), left: Math.round(rect.left),
      viewH: view ? view.innerHeight : 0
    };
  } catch (error) { return null; }
}
/** 官方输入栏必须「有宽有高且在上半可视区」才算可用；只存在 DOM 不算。 */
function officialComposerVisible() {
  const rect = officialComposerRect();
  if (!rect) return false;
  return rect.w > 0 && rect.h > 0 && rect.top >= 0 && rect.top < (rect.viewH || 0);
}
/** 我们自己的自绘输入框是否真的可见（降级态的最后一道输入入口）。 */
function ownComposerVisible() {
  const prompt = $('#prompt');
  if (!prompt || typeof prompt.getBoundingClientRect !== 'function') return false;
  if (prompt.offsetParent === null) return false;
  const rect = prompt.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}
/** 截掉 URL 的 query / hash，避免把可能带 token 的地址写进诊断/日志。 */
function officialRedactUrl(value) {
  return String(value || '').replace(/[?#].*$/, '').slice(0, 200);
}
/** 当前可见的输入框数量（官方 + 自绘），页面任何时刻必须恰好 1 个。 */
function officialVisibleInputs() {
  let inputs = 0;
  if (ownComposerVisible()) inputs += 1;
  if (officialComposerVisible()) inputs += 1;
  return inputs;
}
/**
 * 诊断记录（落 localStorage["dshhp:diag"]，配 tools/diag-export.mjs 从 Electron 的
 * Local Storage/leveldb 里读出来落盘）：真机没有 CDP 口，这是唯一能回传现场的办法。
 * 只写 origin/URL（去 query）/尺寸/数量，不写 token 与消息内容。
 */
function officialDiagRecord(tag) {
  const frame = officialFrame();
  const doc = officialDoc();
  const composerRect = officialComposerRect();
  let frameInfo = { readyState: '', url: '', title: '', composerExists: false, composerRect: null, rootNodes: 0 };
  if (doc) {
    frameInfo.readyState = String(doc.readyState || '');
    try { frameInfo.url = officialRedactUrl(doc.location ? doc.location.href : ''); } catch (error) { frameInfo.url = '<blocked>'; }
    frameInfo.title = String(doc.title || '').slice(0, 120);
    frameInfo.composerExists = !!officialComposerEl();
    frameInfo.composerRect = composerRect;
    const root = doc.querySelector('#root');
    frameInfo.rootNodes = root ? root.querySelectorAll('*').length : 0;
  }
  const prompt = $('#prompt');
  const ownRect = prompt && typeof prompt.getBoundingClientRect === 'function' ? prompt.getBoundingClientRect() : null;
  let frameSrc = '';
  try { frameSrc = frame ? officialRedactUrl(String(frame.src || '')) : ''; } catch (error) { frameSrc = ''; }
  return {
    at: new Date().toISOString(),
    tag: String(tag || ''),
    origin: officialOriginKey(location),
    protocol: String(location.protocol || ''),
    protocolSupported: officialProtocolSupportsIframe(),
    topLevel: (function () { try { return window.self === window.top; } catch (error) { return false; } })(),
    hasDshDesktopBoot: typeof window.dshDesktopBoot !== 'undefined',
    hasDshPlatform: typeof window.dshPlatform !== 'undefined',
    hasBootGlobal: typeof window.__DSH_BOOT__ !== 'undefined',
    href: officialRedactUrl(location.href),
    frameSrc: frameSrc,
    mode: String(state.official.mode || ''),
    reason: String(state.official.reason || '').slice(0, 200),
    inject: String(state.official.injectState || ''),
    inputs: officialVisibleInputs(),
    ownComposer: {
      hidden: $('#composerDock') ? $('#composerDock').hidden : null,
      visible: ownComposerVisible(),
      rect: ownRect ? { w: Math.round(ownRect.width), h: Math.round(ownRect.height), top: Math.round(ownRect.top) } : null
    },
    viewport: { w: window.innerWidth, h: window.innerHeight },
    iframeViewport: doc && doc.defaultView ? { w: doc.defaultView.innerWidth, h: doc.defaultView.innerHeight } : null,
    frame: frameInfo
  };
}
/** 追加一条诊断到 localStorage（有上限，绝不无限长；失败静默——诊断不能影响主功能）。 */
function officialDiagAppend(tag) {
  try {
    const record = officialDiagRecord(tag);
    let list = [];
    try {
      const raw = window.localStorage.getItem('dshhp:diag');
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) list = parsed;
    } catch (error) { list = []; }
    list.push(record);
    while (list.length > 24) list.shift();
    let text = JSON.stringify(list);
    while (text.length > 12000 && list.length > 1) {
      list.shift();
      text = JSON.stringify(list);
    }
    window.localStorage.setItem('dshhp:diag', text);
    window.localStorage.setItem('dshhp:diag:last', JSON.stringify(record));
    state.official.diagCount = list.length;
    return true;
  } catch (error) { return false; }
}
/**
 * 一次性自检：origin / iframe 实际 src / 视图模式 / 降级原因 / 可见输入框数量，
 * 写进 <html data-dshhp-*> + 降级或 0 输入框时 console.error。
 */
function officialSelfCheck() {
  const root = document.documentElement;
  if (!root) return;
  const frame = officialFrame();
  let src = '';
  try { src = frame ? String(frame.src || '') : ''; } catch (error) { src = ''; }
  const inputs = officialVisibleInputs();
  root.setAttribute('data-dshhp-origin', officialOriginKey(location));
  root.setAttribute('data-dshhp-frame-src', officialRedactUrl(src));
  root.setAttribute('data-dshhp-official', String(state.official.mode || ''));
  root.setAttribute('data-dshhp-official-reason', String(state.official.reason || '').slice(0, 200));
  root.setAttribute('data-dshhp-inputs', String(inputs));
  root.setAttribute('data-dshhp-inject', String(state.official.injectState || ''));
  if (state.official.mode === 'fallback' || inputs === 0) {
    try {
      console.error('[dshhp-official] 现场异常：mode=' + state.official.mode + ' inputs=' + inputs +
        ' reason=' + state.official.reason + ' origin=' + officialOriginKey(location) + ' frameSrc=' + officialRedactUrl(src));
    } catch (error) { /* 老内核没有 console.error 也不影响页面 */ }
  }
}
/**
 * 官方 iframe 当前真正显示的会话 id：读 [data-conversation-session] 属性（稳定 data 钩子）。
 * 比标题早、也比标题稳（标题要等会话数据加载完才变成「<会话标题> — DeepSeek Harness」）。
 */
function officialConversationSessionId() {
  const doc = officialDoc();
  if (!doc) return '';
  const nodes = doc.querySelectorAll('[data-conversation-session]');
  for (let index = 0; index < nodes.length; index += 1) {
    const value = nodes[index].getAttribute('data-conversation-session');
    if (typeof value === 'string' && value !== '') return value;
  }
  return '';
}
/** 官方 localStorage 当前会话（同源共享；读不到就空串）。 */
function officialCurrentSessionId() {
  try {
    const raw = window.localStorage.getItem(OFFICIAL_SESSION_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.sessionId === 'string' ? parsed.sessionId : '';
  } catch (error) { return ''; }
}
function officialWriteCurrentSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  try {
    window.localStorage.setItem(OFFICIAL_SESSION_KEY, JSON.stringify({ sessionId: sessionId }));
    return true;
  } catch (error) { return false; }
}
function officialSessionTitle(sessionId) {
  const butler = state.butler;
  if (!butler || butler.kind !== 'real' || !butler.data || !Array.isArray(butler.data.nodes)) return '';
  const node = butler.data.nodes.filter(function (item) { return item && item.id === sessionId; })[0];
  return node && typeof node.title === 'string' ? node.title : '';
}
/** 会话的人类可读标签（标题优先，没有就 id 后 8 位）。 */
function officialSessionLabel(sessionId) {
  const title = officialSessionTitle(sessionId);
  return title !== '' ? title : (String(sessionId).replace(/^session-/, '').slice(0, 8) || '目标会话');
}
/**
 * 首次进入官方视图时**应该显示哪个会话**：
 *   手动选择 / 恢复层记住的 target 优先，其次 api/butler/sessions 的绑定会话（config 固定）。
 * 空串 = 没有可定位的目标（官方首页状态，要如实提示）。
 */
function officialDesiredSessionId() {
  if (state.dialog && typeof state.dialog.target === 'string' && state.dialog.target !== '') return state.dialog.target;
  const binding = bindingOf();
  if (binding && binding.available === true && typeof binding.sessionId === 'string' && binding.sessionId !== '') {
    return binding.sessionId;
  }
  return '';
}

/* ---------- 视图切换 / 状态行 ---------- */
function officialNoteShow(text, bad, retry) {
  const note = $('#officialNote');
  const label = $('#officialNoteText');
  const btn = $('#officialRetry');
  if (!note || !label) return;
  note.hidden = !text;
  note.className = 'official-note' + (bad ? ' bad' : '');
  label.textContent = text || '';
  if (btn) btn.hidden = retry !== true;
}
function officialTag(mode) {
  const tag = $('#viewModeTag');
  if (!tag) return;
  if (mode === 'live') {
    tag.textContent = '官方视图';
    tag.className = 'view-tag';
    tag.title = '中栏 = 同源 iframe 官方会话视图（官方侧栏/右栏已隐藏）';
  } else if (mode === 'fallback') {
    tag.textContent = '降级 · 自绘对话';
    tag.className = 'view-tag bad';
    tag.title = '官方会话视图不可用，已回退到自绘对话流（原因见下方状态行）';
  } else if (mode === 'idle') {
    tag.textContent = '官方视图暂停';
    tag.className = 'view-tag';
    tag.title = '离开大管家页已销毁官方 iframe（不占第二个客户端）；回来会自动重建';
  } else {
    tag.textContent = '官方视图加载中';
    tag.className = 'view-tag';
    tag.title = '正在加载同源 iframe 官方会话视图';
  }
}
/** 按模式切中栏：live 显示官方 iframe；loading / fallback 显示自绘对话流。 */
function officialApplyMode() {
  const mode = state.official ? state.official.mode : 'loading';
  const liveTab = mode === 'live' && state.page === 'butler' && RESTORE_DOM.currentTab() === 'dialogue';
  const view = $('#officialView');
  const thread = $('#thread');
  const composer = $('#composerDock');
  if (view) view.hidden = !liveTab;
  if (thread) thread.hidden = liveTab;
  // 三态都必须**恰好一个**可见输入框：
  //   live     → 官方 iframe 自带 composer（自绘隐藏）
  //   loading  → 官方还没起来：先显示自绘 composer（可禁用，但绝不允许消失；
  //              桌面壳里 loading 会到 25s，不允许出现「输入框空白期」）
  //   fallback → 自绘 composer（官方 iframe 已销毁）
  // idle（离开本页）→ 隐藏，页面上本来也看不到。
  const composerAllowed = mode === 'fallback' || mode === 'loading';
  if (composer) {
    composer.hidden = !composerAllowed;
    if (composerAllowed) {
      // hidden 属性必须是 false（再兜一次，防状态漏设把最后一道输入入口弄丢）。
      composer.removeAttribute('hidden');
      composer.hidden = false;
    }
  }
}
function officialRender() {
  const mode = state.official.mode;
  officialApplyMode();
  officialTag(mode);
  if (mode === 'loading') officialNoteShow('正在连接桌面端会话…', false, false);
  else if (mode === 'fallback') officialNoteShow('官方视图不可用：' + state.official.reason + ' —— 已回退自绘对话流', true, true);
  else officialNoteShow('', false, false);
  markState();
  officialSelfCheck();
}

/* ---------- 去壳：注入 / drift / 清理 ---------- */
/** iframe 文档里插入去壳样式（唯一 id，可重复调用），返回 drift 像素。 */
function officialInject() {
  const doc = officialDoc();
  const frameEl = officialFrameEl(doc);
  if (!doc || !frameEl || !doc.head) return 0;
  // 注入前先记官方输入框是否可见：去壳只该藏 sidebar/rightbar，如果注入后把 composer
  // 藏掉或裁掉，整份回滚（宁可留着官方外壳，也不能丢输入框）。
  const composerWasVisible = officialComposerVisible();
  let style = doc.getElementById(OFFICIAL_SHELL.styleId);
  if (!style) {
    style = doc.createElement('style');
    style.id = OFFICIAL_SHELL.styleId;
    doc.head.appendChild(style);
  }
  style.textContent = OFFICIAL_HIDE_CSS;
  const drift = officialDriftOf(doc);
  officialApplyDrift(doc, drift);
  if (doc.documentElement && !doc.documentElement.hasAttribute('data-dshhp-embed')) {
    doc.documentElement.setAttribute('data-dshhp-embed', '');
  }
  officialBindScroll(doc);
  if (composerWasVisible && !officialComposerVisible()) {
    officialRemoveInject();
    state.official.injectState = 'reverted:composer';
    state.official.drift = 0;
    officialSelfCheck();
    return 0;
  }
  state.official.injectState = 'on';
  state.official.drift = drift;
  return drift;
}
/** 侧栏轨道宽度（drift）：侧栏列已 display:none，但 grid 轨道还在。读不到返回 0。 */
function officialDriftOf(doc) {
  const frameEl = officialFrameEl(doc);
  if (!frameEl) return 0;
  let first = 0;
  try {
    const tracks = String(doc.defaultView.getComputedStyle(frameEl).gridTemplateColumns || '').trim();
    const parsed = parseFloat(tracks.split(/\s+/)[0] || '0');
    if (Number.isFinite(parsed) && parsed > 0) first = Math.round(parsed);
  } catch (error) { first = 0; }
  if (first > 0) return first;
  // 兜底：iframe 视口刚从 0 变宽时首段可能一时读成 0，用中栏实际左偏移（= 它前面空轨道的和）补。
  const center = doc.querySelector(OFFICIAL_SHELL.center);
  if (!center) return 0;
  const left = Math.round(center.getBoundingClientRect().left);
  return left > 0 ? left : 0;
}
/**
 * 把空掉的侧栏轨道推到 iframe 视口外：只动 frame 的 margin-left / width，
 * 绝不改官方 grid-template-columns（React 行内 style，改了中栏会缩到 ~560px）。
 */
function officialApplyDrift(doc, drift) {
  const frameEl = officialFrameEl(doc);
  if (!frameEl) return;
  if (!drift || drift <= 0) {
    frameEl.style.removeProperty('margin-left');
    frameEl.style.removeProperty('width');
    return;
  }
  frameEl.style.setProperty('margin-left', '-' + drift + 'px', 'important');
  frameEl.style.setProperty('width', 'calc(100% + ' + drift + 'px)', 'important');
}
/** 移除去壳样式 + 还原 frame 行内 style（离开大管家页 / 切轨迹 tab / 降级 / 关闭页面时调用）。 */
function officialRemoveInject() {
  const doc = officialDoc();
  if (doc) {
    const style = doc.getElementById(OFFICIAL_SHELL.styleId);
    if (style && style.parentNode) style.parentNode.removeChild(style);
    const frameEl = officialFrameEl(doc);
    if (frameEl) {
      frameEl.style.removeProperty('margin-left');
      frameEl.style.removeProperty('width');
    }
    if (doc.documentElement && doc.documentElement.hasAttribute('data-dshhp-embed')) {
      doc.documentElement.removeAttribute('data-dshhp-embed');
    }
  }
  state.official.drift = 0;
}
/** 官方视图可见 → 注入并复检 drift；不可见 → 移除注入（不污染官方页）。幂等。 */
function officialSyncShell() {
  if (officialViewVisible()) {
    const doc = officialDoc();
    if (doc && officialFrameEl(doc)) officialInject();
  } else {
    officialRemoveInject();
  }
}
/** iframe 内会话滚动区：滚动时按会话记滚动位置 + 清零未读（每个元素只绑一次）。 */
function officialBindScroll(doc) {
  const el = doc ? doc.querySelector(OFFICIAL_SHELL.scroll) : null;
  if (!el || el.__dshhpBound) return;
  el.__dshhpBound = true;
  el.addEventListener('scroll', function () {
    state.dialog.stickBottom = false;
    scheduleScrollSave();
    maybeMarkSeen();
    updateUnreadBadge();
  }, { passive: true });
}

/* ---------- iframe 生命周期：动态创建 / 真移除（离开页面即销毁，回来重建） ---------- */
function officialStartWatch() {
  if (state.official.watchTimer) return;
  state.official.watchTimer = setInterval(function () {
    if (document.hidden) return;
    if (!officialViewVisible()) return;
    const doc = officialDoc();
    if (doc && officialFrameEl(doc)) officialInject();
    officialSelfCheck();
  }, OFFICIAL_WATCH_MS);
}
function officialStopWatch() {
  if (!state.official.watchTimer) return;
  clearInterval(state.official.watchTimer);
  state.official.watchTimer = null;
}
/** 建立 iframe 真元素（重复调用幂等）。 */
function officialCreateFrame() {
  const host = $('#officialView');
  if (!host) return null;
  let frame = $('#officialFrame');
  if (frame) return frame;
  frame = document.createElement('iframe');
  frame.id = 'officialFrame';
  frame.className = 'official-frame';
  frame.title = '官方会话视图（同源 iframe）';
  frame.addEventListener('load', officialOnFrameLoad);
  host.appendChild(frame);
  officialStartWatch();
  officialSelfCheck();
  return frame;
}
/** 真移除 iframe 元素（不是 display:none / about:blank 留着）：卸载后立刻少一个客户端连接/订阅。 */
function officialDropFrame() {
  officialStopTimer();
  officialStopWatch();
  officialRemoveInject();
  const frame = $('#officialFrame');
  if (frame) {
    frame.removeEventListener('load', officialOnFrameLoad);
    try { frame.src = 'about:blank'; } catch (error) { /* 元素马上删 */ }
    if (frame.parentNode) frame.parentNode.removeChild(frame);
  }
  state.official.sessionId = '';
  state.official.drift = 0;
  state.official.alignState = '';
  state.official.switching = false;
  state.official.readyAt = 0;
  state.official.injectState = '';
  state.restore.appliedFor = '';
  officialAlignTries = 0;
}
function officialFrameAlive() { return !!$('#officialFrame'); }
/**
 * 页面 / 页签可见性驱动的生命周期：
 *   离开大管家页、切到轨迹 tab、面板整体 hidden → 真正移除 iframe（订阅立刻降回一个客户端）；
 *   回来 → 重建 + 轻量加载态（自绘对话流暂留底），就绪后自动重新定位会话；只有超预算才降级。
 */
function officialEnsureFrame() {
  const want = state.page === 'butler' && RESTORE_DOM.currentTab() === 'dialogue' && !document.hidden;
  if (!want) {
    if (officialFrameAlive()) {
      officialDropFrame();
      state.official.mode = 'idle';
      state.official.reason = '';
      officialRender();
      officialSelfCheck();
      officialDiagAppend('idle');
    } else if (state.official.mode === 'live' || state.official.mode === 'loading') {
      state.official.mode = 'idle';
      officialRender();
      officialSelfCheck();
      officialDiagAppend('idle');
    }
    return;
  }
  if (officialFrameAlive()) {
    if (state.official.mode === 'live') officialSyncShell();
    officialSelfCheck();
    return;
  }
  // 桌面壳（dsh-app:）里 iframe 必然起不来（见 officialProtocolSupportsIframe 注释）：
  // 直接走自绘视图，不再白等预算 —— 而且自绘 composer 会一直可见。
  if (!officialProtocolSupportsIframe()) {
    if (state.official.mode !== 'fallback') {
      state.official.attempt += 1;
      officialFallback(state.official.attempt, officialUnsupportedReason());
    }
    return;
  }
  state.official.mode = 'loading';
  state.official.reason = '';
  state.official.alignState = '';
  officialAlignTries = 0;
  officialRender();
  officialBoot({ rebuild: true });
}

/* ---------- 加载尝试 / 就绪 / 降级 ---------- */
function officialStopTimer() {
  if (state.official.timer) {
    clearTimeout(state.official.timer);
    state.official.timer = null;
  }
}
function officialReady(attempt) {
  if (state.official.attempt !== attempt) return false;
  state.official.mode = 'live';
  state.official.reason = '';
  state.official.readyAt = Date.now();
  state.official.budgetMs = 0;
  officialStopTimer();
  officialRender();
  officialSyncTarget();
  // iframe 视口是刚从 display:none（0 宽）变宽的：等一帧再量 drift / 注入，
  // 否则 grid 首段轨道可能一时读成 0（去掉壳时中栏会先小一截再跳回来）。
  // ponytail: 三段复查足够（React 首帧 + 布局稳定）；再碎还有 watch interval 每 1.2 秒兜底。
  [80, 400, 1400].forEach(function (delay) {
    setTimeout(function () {
      if (state.official.mode !== 'live') return;
      officialSyncShell();
      applyPendingScroll();
      if (delay >= 1400) maybeMarkSeen();
    }, delay);
  });
  // 官方会话视图必须带底部输入栏（「像官方会话页一样完整」）：没有就如实降级，别让用户面对一个
  // 只有消息流、没有任何输入入口的中栏。宽/窄断点下都按同一判据兜。
  const askComposer = function (delay) {
    setTimeout(function () {
      if (state.official.mode !== 'live') return;
      if (officialComposerVisible()) {
        officialSelfCheck();
        officialDiagAppend('ready');
        return;
      }
      if (delay === 1400) { askComposer(1800); return; }
      officialFallback(attempt, '官方会话视图没有渲染出可用的底部输入栏（composer 不存在或宽高为 0）');
    }, delay);
  };
  askComposer(1400);
  // 就绪后再自动对齐一次：全新 profile / 重建后官方可能停在欢迎页，要定位到绑定 / 恢复的会话。
  setTimeout(function () { if (state.official.mode === 'live') officialAlignMaybe(); }, 250);
  return true;
}
function officialFallback(attempt, reason) {
  if (attempt && state.official.attempt !== attempt) return;
  officialStopTimer();
  officialDropFrame();
  state.official.mode = 'fallback';
  state.official.reason = String(reason || '官方会话视图不可用');
  officialRender();
  officialSelfCheck();
  officialDiagAppend('fallback');
}
/** 一次加载尝试：等官方骨架出现；出现 → live，超时 → fallback。 */
function officialAttempt(attempt) {
  const tick = function () {
    if (state.official.attempt !== attempt) return;
    const doc = officialDoc();
    if (doc && officialFrameEl(doc)) { officialReady(attempt); return; }
    if (Date.now() >= state.official.deadline) {
      const budget = Number(state.official.budgetMs) || OFFICIAL_READY_TIMEOUT_MS;
      officialFallback(attempt, '官方会话视图 ' + Math.round(budget / 1000) + ' 秒内未就绪（同源 iframe 未出现官方骨架）');
      return;
    }
    state.official.timer = setTimeout(tick, 200);
  };
  tick();
}
/** iframe load（重建 / 重试 / 重载）→ 开始新尝试；切会话流程自己等，避免两个 attempt 抢状态。 */
function officialOnFrameLoad() {
  if (state.official.switching) return;
  if (!officialFrameAlive()) return;
  state.official.attempt += 1;
  const loadingBudget = state.official.mode === 'loading' ? Number(state.official.bootDeadline || 0) : 0;
  state.official.deadline = Math.max(Date.now() + OFFICIAL_READY_TIMEOUT_MS, loadingBudget);
  officialStopTimer();
  if (state.official.mode !== 'live') {
    state.official.mode = 'loading';
    officialRender();
  }
  officialAttempt(state.official.attempt);
}
/**
 * 创建 iframe 并导航到同源根路径（相对 "/" 解析；兼容 Electron dsh-app: 自定义安全协议）。
 * 恢复目标 / 绑定会话先写进官方 localStorage 少一次重载；ready 后 officialAlignMaybe 兜底对齐。
 */
function officialBoot(options) {
  const opts = options && typeof options === 'object' ? options : {};
  if (!officialProtocolSupportsIframe()) {
    state.official.attempt += 1;
    officialFallback(state.official.attempt, officialUnsupportedReason());
    return;
  }
  const frame = officialCreateFrame();
  if (!frame) {
    state.official.attempt += 1;
    officialFallback(state.official.attempt, '页面缺少官方视图容器 #officialView');
    return;
  }
  const url = officialFrameUrl();
  if (!officialSameOrigin(url)) {
    state.official.attempt += 1;
    officialFallback(state.official.attempt, '官方视图 URL 不是同源（' + url + '）');
    return;
  }
  const remembered = (state.dialog && state.dialog.target) || restorePendingSession || officialDesiredSessionId() || '';
  if (remembered) officialWriteCurrentSession(remembered);
  state.official.mode = 'loading';
  state.official.reason = '';
  state.official.budgetMs = opts.rebuild ? OFFICIAL_REBUILD_TIMEOUT_MS : OFFICIAL_READY_TIMEOUT_MS;
  state.official.bootDeadline = Date.now() + state.official.budgetMs;
  state.official.deadline = state.official.bootDeadline;
  officialRender();
  officialSelfCheck();
  // 看门狗：连 load 事件都没来（被拦 / 挂住）也要在预算耗尽后降级，不许一直挂着。
  const bootAttempt = state.official.attempt + 1;
  state.official.attempt = bootAttempt;
  setTimeout(function () {
    if (state.official.attempt !== bootAttempt) return;
    if (state.official.mode !== 'loading') return;
    officialFallback(bootAttempt, '官方会话视图 ' + Math.round(state.official.budgetMs / 1000) + ' 秒内没有加载（同源 iframe 未触发 load）');
  }, state.official.budgetMs + 500);
  try { frame.src = url; } catch (error) {
    state.official.attempt += 1;
    officialFallback(state.official.attempt, '同源 iframe 加载失败：' + shortReason(error));
  }
}
function officialWaitFor(condition, timeoutMs) {
  return new Promise(function (resolve) {
    const deadline = Date.now() + timeoutMs;
    const tick = function () {
      if (condition()) { resolve(true); return; }
      if (Date.now() >= deadline) { resolve(false); return; }
      setTimeout(tick, 150);
    };
    tick();
  });
}
/** 把绑定条/对话数据源同步成官方视图真实显示的会话（不猜、不冒充）。 */
function officialSyncTarget() {
  const id = officialCurrentSessionId();
  if (!id) return;
  state.official.sessionId = id;
  if (state.dialog && state.dialog.target === id && state.dialog.kind === 'real') {
    renderSessionPicker();
    return;
  }
  closeDialogStream('official-sync');
  state.dialog = resetDialogState({ target: id, stream: null });
  restorePendingSession = '';
  state.restore.appliedFor = '';
  restoreWrite(RESTORE_KEYS.session, id);
  renderSessionPicker();
  renderDialog();
  renderDialogHeader();
  loadDialog();
}
/**
 * 让官方 iframe 定位到指定会话：写 localStorage["dsh.sessions.current"] → 重载 →
 * 等官方骨架 → 等官方会话区 [data-conversation-session] 变成目标（最多 8 秒；
 * 切会话时允许用文档标题兜底）。返回 { ok, shown, title, attempt, reason }，不抛。
 */
async function officialAimAt(target, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const frame = officialFrame();
  if (!frame) return { ok: false, reason: '页面缺少官方视图容器 #officialFrame', attempt: state.official.attempt, shown: '', title: '' };
  if (!officialWriteCurrentSession(target)) {
    return { ok: false, reason: '写 localStorage[' + OFFICIAL_SESSION_KEY + '] 失败', attempt: state.official.attempt, shown: '', title: '' };
  }
  state.official.switching = true;
  const attempt = state.official.attempt + 1;
  state.official.attempt = attempt;
  officialStopTimer();
  const loaded = new Promise(function (resolve) {
    let done = false;
    const finish = function (ok) {
      if (done) return;
      done = true;
      frame.removeEventListener('load', onLoad);
      resolve(ok);
    };
    const onLoad = function () { finish(true); };
    frame.addEventListener('load', onLoad);
    setTimeout(function () { finish(false); }, OFFICIAL_SWITCH_TIMEOUT_MS);
  });
  try {
    if (frame.contentWindow && frame.contentWindow.location) frame.contentWindow.location.reload();
    else frame.src = '/';
  } catch (error) {
    try { frame.src = '/'; } catch (error2) { /* 统一按失败处理 */ }
  }
  const okLoad = await loaded;
  let okReady = false;
  if (okLoad) {
    okReady = await officialWaitFor(function () {
      if (state.official.attempt !== attempt) return false;
      const doc = officialDoc();
      return !!(doc && officialFrameEl(doc));
    }, OFFICIAL_SWITCH_TIMEOUT_MS);
  }
  state.official.switching = false;
  if (!okReady) {
    return { ok: false, reason: '重载后官方视图 ' + Math.round(OFFICIAL_SWITCH_TIMEOUT_MS / 1000) + ' 秒内未就绪', attempt: attempt, shown: '', title: '' };
  }
  officialReady(attempt);
  const beforeTitle = typeof opts.beforeTitle === 'string' ? opts.beforeTitle : '';
  const expectedTitle = typeof opts.expectedTitle === 'string' ? opts.expectedTitle : '';
  const confirmTimeout = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : OFFICIAL_READY_TIMEOUT_MS;
  const matched = await officialWaitFor(function () {
    if (state.official.mode !== 'live') return false;
    const shown = officialConversationSessionId();
    if (shown !== '') return shown === target;
    if (opts.allowTitle !== true) return false;
    const title = officialDocTitle();
    return expectedTitle ? title.indexOf(expectedTitle) !== -1 : (title !== beforeTitle && title !== '');
  }, confirmTimeout);
  return {
    ok: matched,
    reason: matched ? '' : '官方会话区 ' + Math.round(confirmTimeout / 1000) + ' 秒内没有出现目标会话（仍停在欢迎页或别的会话）',
    shown: officialConversationSessionId(),
    title: officialDocTitle(),
    attempt: attempt
  };
}

/**
 * 首次进入官方视图时自动对齐到「应该显示的会话」（恢复目标 / config 绑定会话）。
 * 真机验收抓到的问题：全新浏览器 profile 第一次打开时 localStorage 没有 dsh.sessions.current，
 * 官方 "/" 会停在欢迎页（「探索未至之境 · 选择工作区开始」），看着像正常渲染、其实不是大管家会话。
 * 所以这里：官方会话区没指向目标 → 写 localStorage + 重载 + 校验；
 * 校验不过 → 降级回自绘对话流并写明原因（绝不停在官方首页假装正常）。
 */
let officialAlignTries = 0;
function officialAlignMaybe() {
  if (state.official.mode !== 'live') return;
  if (state.official.alignState === 'running' || state.official.alignState === 'done') return;
  const desired = officialDesiredSessionId();
  if (!desired) {
    // 绑定会话 / 恢复目标可能晚于 iframe 就绪（api/butler/sessions 首轮还没回来）：稍后再看。
    if (officialAlignTries < 20) {
      officialAlignTries += 1;
      state.official.alignState = 'waiting';
      setTimeout(function () {
        if (state.official.alignState !== 'waiting') return;
        state.official.alignState = '';
        officialAlignMaybe();
      }, 1500);
      return;
    }
    officialNoteShow('官方视图未指向任何会话（没有绑定 / 恢复目标），当前是官方首页', true, false);
    return;
  }
  const shown = officialConversationSessionId();
  if (shown === desired) {
    state.official.alignState = 'done';
    officialNoteShow('', false, false);
    return;
  }
  state.official.alignState = 'running';
  officialNoteShow('官方视图未指向会话，正在定位到「' + officialSessionLabel(desired) + '」…', false, false);
  officialAimAt(desired, { timeoutMs: OFFICIAL_ALIGN_TIMEOUT_MS }).then(function (result) {
    if (result.ok) {
      state.official.alignState = 'done';
      officialNoteShow('', false, false);
      return;
    }
    state.official.alignState = 'failed';
    officialFallback(result.attempt || state.official.attempt,
      '官方视图没有指向绑定会话「' + officialSessionLabel(desired) + '」（' + result.reason + '）');
  }).catch(function (error) {
    state.official.alignState = 'failed';
    officialFallback(state.official.attempt, '官方视图定位会话失败：' + shortReason(error) + ' —— 已回退自绘对话流');
  });
}

/** 用户手动切会话：同一套 officialAimAt，成功 toast；失败如实提示「切换未确认」不假成功。 */
async function officialSwitchSession(sessionId) {
  const target = typeof sessionId === 'string' ? sessionId : '';
  const current = officialCurrentSessionId();
  if (target === '') {
    // 「自动」：不写官方键，视图跟随 DSH 当前会话；绑定条同步成真实显示的那个会话。
    officialSyncTarget();
    toast('自动模式：官方视图跟随 DSH 当前会话');
    return;
  }
  if (target === current && state.official.mode === 'live') {
    officialSyncTarget();
    toast('已在该会话：' + officialSessionLabel(target));
    return;
  }
  // 手动切换优先：别让自动对齐在重载过程中插一脚。
  state.official.alignState = 'done';
  const beforeTitle = officialDocTitle();
  const expectedTitle = officialSessionTitle(target);
  const result = await officialAimAt(target, {
    allowTitle: true,
    expectedTitle: expectedTitle,
    beforeTitle: beforeTitle,
    // 冷启动 / 刚重载完官方要 8~10 秒才把会话挂上，给足窗口再判「切换未确认」。
    timeoutMs: OFFICIAL_ALIGN_TIMEOUT_MS
  });
  if (result.ok) {
    toast('已切换会话：' + (expectedTitle || officialSessionLabel(target)));
    officialNoteShow('', false, false);
    return;
  }
  officialNoteShow('切换未确认：已写入会话选择并重载官方视图，但官方会话区为「' +
    (result.shown ? result.shown.slice(0, 32) : '空（官方首页）') + '」、标题为「' + (result.title || '空') + '」' +
    (expectedTitle ? '，期望「' + expectedTitle + '」' : '') + '；可重试或改用官方页内切换', true, false);
  // 官方视图显示什么就以什么为准：绑定条同步回真实显示的会话（不假报切换成功）。
  officialSyncTarget();
  if (result.shown === '' && state.official.mode === 'live') {
    // 官方停在欢迎页 = 视图不可信：按「未指向会话」处理，回退自绘对话流。
    officialFallback(result.attempt || state.official.attempt,
      '切换后官方视图停在欢迎页（未指向任何会话）');
  }
}

/** 初始化：生命周期（动态创建/销毁）、重试按钮、resize 复检。 */
function initOfficialView() {
  const retry = $('#officialRetry');
  if (retry) retry.addEventListener('click', function () {
    state.official.mode = 'loading';
    state.official.reason = '';
    state.official.alignState = '';
    officialRender();
    officialEnsureFrame();
    toast('正在重试加载官方会话视图…');
  });
  window.addEventListener('resize', function () {
    if (officialViewVisible()) officialInject();
    officialSelfCheck();
  });
  window.addEventListener('pagehide', function () { officialDropFrame(); });
  // 面板整体不可见（切走窗口 / 最小化）→ 销毁 iframe；可见且需要 → 重建。
  document.addEventListener('visibilitychange', function () { officialEnsureFrame(); });
  // 首次进入：只有当前就在「大管家 · 对话」才建 iframe；否则保持 idle，切回来再建。
  officialEnsureFrame();
  // 真机诊断上报：boot 后 3s / 8s / 25s 各落一条到 localStorage["dshhp:diag"]，
  // 由 tools/diag-export.mjs 从 Electron 的 Local Storage/leveldb 读出并写到
  // $DSH_HOME/dsh-html-panel/diag/<date>.log（真机没有 CDP 口，这是唯一能回传现场的路）。
  [3000, 8000, 25000].forEach(function (delay) {
    setTimeout(function () { officialDiagAppend('boot+' + delay); }, delay);
  });
}
/** 调试 / CDP 自检入口（只读 + 受控动作；不暴露 token）。 */
window.__dshhpOfficial = {
  mode: function () { return state.official.mode; },
  reason: function () { return state.official.reason; },
  sessionId: function () { return state.official.sessionId; },
  drift: function () { return state.official.drift; },
  desired: officialDesiredSessionId,
  convSession: officialConversationSessionId,
  alignState: function () { return state.official.alignState; },
  align: officialAlignMaybe,
  visible: officialViewVisible,
  doc: officialDoc,
  frame: function () { return officialFrameEl(officialDoc()); },
  frameAlive: officialFrameAlive,
  frameUrl: officialFrameUrl,
  sameOrigin: function () { return officialSameOrigin(officialFrameUrl()); },
  protocolSupportsIframe: officialProtocolSupportsIframe,
  protocolSupported: officialProtocolSupported,
  unsupportedReason: officialUnsupportedReason,
  markdown: function (text) { return mdLite(text); },
  composer: function () { return !!officialComposerEl(); },
  composerVisible: officialComposerVisible,
  composerRect: officialComposerRect,
  inputs: officialVisibleInputs,
  injectState: function () { return state.official.injectState; },
  diag: officialDiagAppend,
  diagRecord: officialDiagRecord,
  dropFrame: officialDropFrame,
  ensureFrame: officialEnsureFrame,
  selfCheck: officialSelfCheck,
  scroll: officialScrollEl,
  switchTo: officialSwitchSession,
  retry: officialEnsureFrame,
  syncShell: officialSyncShell,
  syncTarget: officialSyncTarget,
  removeInject: officialRemoveInject
};
