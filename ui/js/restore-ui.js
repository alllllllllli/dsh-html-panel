/* =====================================================================
 * 永续常驻 · 恢复层（DOM 适配部分）
 *
 * 只依赖「id 约定 + RESTORE_KEYS 存储结构」：中栏以后整体换成官方会话视图时，
 * 只改 RESTORE_DOM 里这几个取值/应用函数即可；存储格式与回退规则（纯函数部分）不动。
 * ===================================================================== */
const RESTORE_STORE = {
  get: function (key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  },
  set: function (key, value) {
    try { window.localStorage.setItem(key, String(value)); return true; } catch (error) { return false; }
  }
};
function restoreRead(key) { return RESTORE_STORE.get(key); }
function restoreWrite(key, value) { return RESTORE_STORE.set(key, value); }

/** 恢复目标失效 / 存储不可用等提示：常驻一行说明原因（多处原因累积显示），点击关闭。 */
const restoreNoteParts = [];
function showRestoreNote(text) {
  const note = $('#restoreNote');
  if (!note || !text) return;
  if (restoreNoteParts.indexOf(text) === -1) restoreNoteParts.push(text);
  note.hidden = false;
  note.textContent = '恢复提示：' + restoreNoteParts.join('；');
}
function hideRestoreNote() {
  restoreNoteParts.length = 0;
  const note = $('#restoreNote');
  if (!note) return;
  note.hidden = true;
  note.textContent = '';
}

/** 恢复层对 DOM / 会话数据源的唯一依赖面（中栏换成官方会话视图时只改这里）。 */
const RESTORE_DOM = {
  /**
   * 1.2.0：可滚动的消息容器。官方视图 live 时是 iframe 里的会话滚动区
   * （[data-conversation-scroll]），否则/兜底时是自绘对话流 #thread。
   * 滚动位置仍按会话存 dshhp:scroll，但语义从「自绘列表的 scrollTop」扩展为
   * 「当前可见会话视图的 scrollTop」。
   */
  thread: function () {
    if (state.official && state.official.mode === 'live') {
      const live = officialScrollEl();
      if (live) return live;
    }
    return $('#thread');
  },
  /** 当前对话的会话键：绑定的专属会话优先，其次手动选择；都没有就空串（不记）。 */
  sessionId: function () {
    const dialog = state.dialog || {};
    if (typeof dialog.boundSessionId === 'string' && dialog.boundSessionId !== '') return dialog.boundSessionId;
    return dialog.target || '';
  },
  dialogKind: function () { return state.dialog && state.dialog.kind ? state.dialog.kind : 'loading'; },
  messages: function () {
    return state.dialog && Array.isArray(state.dialog.messages) ? state.dialog.messages : [];
  },
  dialogData: function () { return state.dialog && state.dialog.data ? state.dialog.data : null; },
  sessionOptions: function () {
    const pick = $('#sessionPick');
    if (!pick) return null;
    const options = pick.options ? Array.prototype.slice.call(pick.options) : [];
    return options.map(function (option) { return option.value; }).filter(function (value) { return value !== ''; });
  },
  currentTab: function () {
    const tab = document.querySelector('.tabs-row [data-tab][aria-selected="true"]');
    return tab ? tab.getAttribute('data-tab') : 'dialogue';
  }
};

let restorePendingSession = '';
let scrollSaveTimer = null;

function cursorOf(sessionId) {
  if (!state.restore || !state.restore.cursors || !sessionId) return null;
  const value = state.restore.cursors[sessionId];
  return Number.isFinite(value) ? value : null;
}
function saveCursor(sessionId, cursor) {
  if (!sessionId || !Number.isFinite(cursor) || cursor <= 0 || !state.restore) return;
  state.restore.cursors[sessionId] = Math.floor(cursor);
  restoreWrite(RESTORE_KEYS.cursors, JSON.stringify(state.restore.cursors));
}
/** 立刻把当前会话的滚动位置写进 storage（切会话 / pagehide 时调用）。 */
function saveScrollNow() {
  const sessionId = RESTORE_DOM.sessionId();
  const thread = RESTORE_DOM.thread();
  if (!sessionId || !thread || !state.restore) return;
  state.restore.scroll[sessionId] = Math.max(0, Math.round(thread.scrollTop));
  restoreWrite(RESTORE_KEYS.scroll, JSON.stringify(state.restore.scroll));
}
function scheduleScrollSave() {
  if (scrollSaveTimer) return;
  scrollSaveTimer = setTimeout(function () { scrollSaveTimer = null; saveScrollNow(); }, 250);
}
/** 首屏 / 切会话后按该会话存的位置恢复滚动；每个会话只套用一次，不跟用户抢滚动。 */
function applyPendingScroll() {
  if (!state.restore) return;
  const sessionId = RESTORE_DOM.sessionId();
  if (!sessionId || state.restore.appliedFor === sessionId) return;
  const live = !!(state.official && state.official.mode === 'live');
  // 官方视图 live 时滚动属于 iframe 文档：等骨架 + 会话内容就绪（滚动区已存在）再套用，
  // 否则 scrollHeight 还没长出来，赋值会被浏览器夹到 0。兜底视图仍按原来的数据条件。
  if (live && !officialScrollEl()) return;
  if (!live && (RESTORE_DOM.dialogKind() !== 'real' || RESTORE_DOM.messages().length === 0)) return;
  state.restore.appliedFor = sessionId;
  const stored = state.restore.scroll ? state.restore.scroll[sessionId] : null;
  if (!Number.isFinite(stored)) return;
  const thread = RESTORE_DOM.thread();
  if (!thread) return;
  state.dialog.stickBottom = false;
  thread.scrollTop = stored;
}
/** 未读徽标：nav「大管家」上显示「上次看到之后新增 N 条」；数据源缺失就隐藏（不显示假值）。 */
function updateUnreadBadge() {
  const badge = $('#navUnread');
  if (!badge) return;
  const sessionId = RESTORE_DOM.sessionId();
  const cursor = sessionId ? cursorOf(sessionId) : null;
  if (RESTORE_DOM.dialogKind() !== 'real' || !sessionId || cursor === null) {
    badge.hidden = true;
    badge.textContent = '';
    badge.removeAttribute('data-count');
    badge.removeAttribute('title');
    return;
  }
  const view = RESTORE_PURE.unread(RESTORE_DOM.messages(), cursor, DIALOG_LIMIT);
  const shown = RESTORE_PURE.unreadBadge(view);
  badge.hidden = shown.hidden;
  badge.textContent = shown.text;
  if (shown.hidden) {
    badge.removeAttribute('data-count');
    badge.removeAttribute('title');
    return;
  }
  badge.setAttribute('data-count', String(shown.count));
  badge.title = '自上次查看后 ' + shown.count + ' 条新消息' + (view.capped ? '（窗口上限，实际可能更多）' : '') +
    ' · 切到「大管家」或滚到底后清零';
}
/** 用户明确切到大管家页 / 滚到底 → 记下最新游标（未读清零）。 */
function markDialogSeen() {
  if (RESTORE_DOM.dialogKind() !== 'real' || RESTORE_DOM.messages().length === 0) return;
  const sessionId = RESTORE_DOM.sessionId();
  const cursor = RESTORE_PURE.nextCursor(RESTORE_DOM.dialogData());
  if (!sessionId || cursor === null) return;
  // 没有前进就不重复写 storage（官方视图可见时每次轮询都会调到这里）。
  const previous = cursorOf(sessionId);
  if (previous !== null && cursor <= previous) return;
  saveCursor(sessionId, cursor);
  updateUnreadBadge();
}
/** 滚到底 → 记游标（未读清零）；不在大管家页 / 不在对话 tab 时不动。 */
function maybeMarkSeen() {
  if (state.page !== 'butler') return;
  // 1.2.0：官方视图可见（live + 对话 tab）= 正在看这段会话 → 直接清零未读。
  // 官方 iframe 内部的滚动贴底信号拿不到，这里以「视图可见」为准。
  if (officialViewVisible()) { markDialogSeen(); return; }
  if (RESTORE_DOM.dialogKind() !== 'real' || RESTORE_DOM.messages().length === 0) return;
  if (RESTORE_DOM.currentTab() !== 'dialogue') return;
  const thread = RESTORE_DOM.thread();
  if (!thread) return;
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
  if (!atBottom) return;
  markDialogSeen();
}

/* ---------------- toast ---------------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.className = 'toast'; }, 2400);
}
