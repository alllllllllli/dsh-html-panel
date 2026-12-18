/* ---------------- 0.7.0 M0：可管理对象清单 api/butler/sessions ---------------- */
function isButlerPayload(data) {
  return !!data && typeof data === 'object' &&
    !!data.root && typeof data.root === 'object' && typeof data.root.id === 'string' &&
    Array.isArray(data.nodes) && Array.isArray(data.remote) &&
    !!data.binding && typeof data.binding === 'object';
}
async function loadButler() {
  try {
    const data = await fetchJson('api/butler/sessions', 7000);
    if (!isButlerPayload(data)) throw new Error('结构不符');
    state.butler = { kind: 'real', data: data, reason: '' };
    noteSuccess('butler');
  } catch (error) {
    const reason = shortReason(error);
    if (state.butler.kind === 'real') {
      noteFailure('butler', reason);
    } else {
      state.butler = { kind: 'missing', data: null, reason: reason };
    }
  }
  renderButler();
  renderDialogHeader();
  renderChrome();
  markState();
  validateRestoredSession();
  maybeAutoEnsure();
}

/**
 * 会话清单回来后校验「上次查看的会话」：不在清单里 → 回退自动绑定 + 页面说明原因。
 * 清单不可用时不校验（保留记录，等下一轮），避免把「没取到」误判成「已失效」。
 */
function validateRestoredSession() {
  if (!restorePendingSession) return;
  if (state.butler.kind !== 'real') return;
  const options = RESTORE_DOM.sessionOptions();
  if (!Array.isArray(options)) return;
  const resolved = RESTORE_PURE.resolveSession(restorePendingSession, options);
  restorePendingSession = '';
  if (!resolved.reason) return;
  state.dialog = resetDialogState({ target: '', boundSessionId: '', stream: null });
  restoreWrite(RESTORE_KEYS.session, '');
  renderSessionPicker();
  showRestoreNote(resolved.reason);
  loadDialog();
}

/* ---------------- 0.7.0 M1：真实对话只读流 api/butler/dialog ---------------- */
function isDialogPayload(data) {
  if (!data || typeof data !== 'object' || typeof data.available !== 'boolean') return false;
  if (data.available === false) return typeof data.reason === 'string';
  return typeof data.sessionId === 'string' && Array.isArray(data.messages) && !!data.state;
}
function dialogQuery(extra) {
  const query = new URLSearchParams();
  if (state.dialog.target) query.set('sessionId', state.dialog.target);
  query.set('limit', String(DIALOG_LIMIT));
  if (extra && Number.isFinite(extra.before) && extra.before > 0) query.set('before', String(extra.before));
  return query.toString();
}
/** 按 seq 去重合并：轮询只更新同 seq 内容，翻旧页时 prepend 再排序。 */
function mergeDialogMessages(incoming, prepend) {
  const map = new Map();
  const existing = Array.isArray(state.dialog.messages) ? state.dialog.messages : [];
  const base = prepend ? incoming.concat(existing) : existing.concat(incoming);
  base.forEach(function (message) {
    if (!message || typeof message.seq !== 'number') return;
    map.set(message.seq, message);
  });
  return Array.from(map.values()).sort(function (a, b) { return a.seq - b.seq; });
}
async function loadDialog(options) {
  const opts = options || {};
  const quiet = opts.quiet === true;
  const before = Number.isFinite(opts.before) && opts.before > 0 ? opts.before : null;
  try {
    const data = await fetchJson('api/butler/dialog?' + dialogQuery({ before: before }), 9000);
    if (!isDialogPayload(data)) throw new Error('结构不符');
    if (data.available === true) {
      const boundChanged = state.dialog.boundSessionId && state.dialog.boundSessionId !== data.sessionId;
      if (boundChanged) { closeDialogStream('bound-changed'); resetDialogRenderCache(); }
      // 换绑/首次加载：整页替换；同一会话轮询：按 seq 合并；翻旧页：prepend 合并。
      const messages = before !== null
        ? mergeDialogMessages(data.messages, true)
        : (boundChanged ? data.messages.slice() : mergeDialogMessages(data.messages, false));
      const previous = state.dialog;
      state.dialog = resetDialogState({
        kind: 'real',
        data: data,
        reason: '',
        messages: messages,
        cursor: Number.isFinite(data.cursor) ? data.cursor : null,
        hasMore: data.hasMore === true,
        target: previous.target,
        boundSessionId: data.sessionId,
        oldestSeq: messages.length ? messages[0].seq : null,
        paging: false,
        stickBottom: boundChanged ? true : previous.stickBottom,
        live: previous.live,
        stream: previous.stream
      });
      noteSuccess('dialog');
      // 0.9.0：真实对话就绪后按当前绑定会话开/续 SSE（失败自动退轮询）。
      ensureDialogStream();
    } else {
      closeDialogStream('dialog-unavailable');
      state.dialog = resetDialogState({
        kind: 'unavailable',
        data: data,
        reason: data.reason || '对话不可用',
        messages: [],
        cursor: null,
        hasMore: false,
        boundSessionId: '',
        oldestSeq: null,
        paging: false,
        live: null
      });
      streamBadge('off');
    }
  } catch (error) {
    const reason = shortReason(error);
    if (quiet) {
      // 后台 tick/兜底拉取失败：保留现有画面，不把「实时」误标成失败。
    } else if (state.dialog.kind === 'real' || state.dialog.kind === 'unavailable') {
      noteFailure('dialog', reason);
    } else {
      state.dialog = resetDialogState({
        kind: 'missing', data: null, reason: reason, messages: [], cursor: null,
        hasMore: false, boundSessionId: '', oldestSeq: null, paging: false, live: null
      });
      streamBadge('off');
    }
  }
  renderDialog();
  renderDialogHeader();
  markState();
}
async function loadEarlierDialog() {
  const dialog = state.dialog;
  if (dialog.paging || dialog.kind !== 'real' || !dialog.hasMore) return;
  const oldest = Number.isFinite(dialog.oldestSeq) ? dialog.oldestSeq : (dialog.messages.length ? dialog.messages[0].seq : 0);
  if (!Number.isFinite(oldest) || oldest <= 0) return;
  state.dialog.paging = true;
  renderDialog();
  await loadDialog({ before: oldest });
}

/* ---------------- 0.9.0：SSE 实时流（SSE 主 + 2 秒轮询兜底） ----------------
 * 约束：live 只做展示、永不写进 state.dialog.messages；durable 列表是唯一事实源。
 * EventSource 只带 sessionId（绝不放写 token）；SSE 断开/404/帧不连续 → 徽标「轮询」
 * 并退回现有轮询，每 30 秒重连；页面隐藏关 ES，可见重连。 */
function streamBadge(kind) {
  const badge = $('#dlgStreamBadge');
  dialogStreamOf().kind = kind;
  document.body.dataset.stream = kind;
  if (!badge) return;
  const visible = state.page === 'butler' && state.dialog.kind === 'real';
  badge.hidden = !visible;
  badge.className = 'stream-badge ' + (kind === 'live' ? 'live' : (kind === 'off' ? 'off' : 'poll'));
  badge.textContent = kind === 'live' ? '实时' : (kind === 'connecting' ? '连接中' : (kind === 'poll' ? '轮询' : '离线'));
  badge.title = kind === 'live'
    ? '实时：SSE 推送 assistant 增量；durable 仍以 2/8 秒轮询为准'
    : (kind === 'connecting' ? '正在建立 SSE 连接…' : (kind === 'poll' ? 'SSE 不可用：已退回 2 秒轮询，每 30 秒尝试重连' : '实时流已关闭（页面隐藏/未绑定）'));
}
/** 只对「当前绑定会话」开流：手动选了别的会话（只读）不流。 */
function streamSessionId() {
  if (state.page !== 'butler' || state.dialog.kind !== 'real') return '';
  const binding = bindingOf();
  const boundId = binding && binding.available === true && typeof binding.sessionId === 'string'
    ? binding.sessionId
    : (state.dialog.boundSessionId || '');
  if (!boundId) return '';
  if (state.dialog.target && state.dialog.target !== boundId) return '';
  return boundId;
}
function closeDialogStream(reason) {
  const s = dialogStreamOf();
  document.body.dataset.streamError = 'closed:' + String(reason || '');
  if (s.tickTimer) { clearTimeout(s.tickTimer); s.tickTimer = null; }
  if (s.retryTimer) { clearTimeout(s.retryTimer); s.retryTimer = null; }
  if (s.pollTimer) { clearTimeout(s.pollTimer); s.pollTimer = null; }
  if (s.es) {
    try { s.es.onerror = null; s.es.close(); } catch (e) { /* 忽略 */ }
    s.es = null;
  }
  s.target = '';
  s.fails = 0;
  state.dialog.live = null;
  streamBadge('off');
  // 立即回收 live 节点（否则断流/换绑后 live 气泡会残留到下一次 renderDialog）。
  if (typeof renderDialog === 'function' && document.getElementById('dialogList')) renderDialog();
}
function scheduleStreamRetry() {
  const s = dialogStreamOf();
  if (s.retryTimer) return;
  s.suppressUntil = Date.now() + STREAM_RETRY_MS;
  s.retryTimer = setTimeout(function () {
    s.retryTimer = null;
    s.suppressUntil = 0;
    if (document.hidden) return;
    ensureDialogStream();
  }, STREAM_RETRY_MS);
}
function fallbackToPolling(reason) {
  const s = dialogStreamOf();
  document.body.dataset.streamError = String(reason || '');
  if (s.es) {
    try { s.es.onerror = null; s.es.close(); } catch (e) { /* 忽略 */ }
    s.es = null;
  }
  if (s.pollTimer) { clearTimeout(s.pollTimer); s.pollTimer = null; }
  state.dialog.live = null;
  streamBadge('poll');
  // 关键：退轮询后由 30s 定时器负责重连，loadDialog 的 ensure 不得每秒重试（否则 429 风暴）。
  if (!s.retryTimer) s.suppressUntil = Date.now() + STREAM_RETRY_MS;
  renderDialog();
  scheduleStreamRetry();
}
function applyLiveFrame(data) {
  if (!data || typeof data !== 'object') return;
  if (typeof data.attemptId !== 'string' || data.attemptId === '') return;
  const previous = state.dialog.live;
  if (previous && previous.attemptId === data.attemptId) {
    // 同一 attempt：保留更长的文本（重连 hello 快照可能落后于本地已显示内容）
    if (typeof data.text === 'string' && data.text.length < previous.text.length) return;
  }
  state.dialog.live = {
    attemptId: data.attemptId,
    revision: Number.isFinite(data.revision) ? data.revision : null,
    turn: Number.isFinite(data.turn) ? data.turn : null,
    step: Number.isFinite(data.step) ? data.step : null,
    startedAt: Number.isFinite(data.startedAt) ? data.startedAt : Date.now(),
    text: typeof data.text === 'string' ? data.text : '',
    thinking: typeof data.thinking === 'string' ? data.thinking : ''
  };
  streamBadge('live');
  renderDialog();
}
function scheduleTickPull() {
  const s = dialogStreamOf();
  if (s.tickTimer) clearTimeout(s.tickTimer);
  s.tickTimer = setTimeout(function () {
    s.tickTimer = null;
    if (document.hidden) return;
    loadDialog({ quiet: true });
  }, STREAM_TICK_DEBOUNCE_MS);
}
function handleStreamEnd(data) {
  state.dialog.live = null;
  renderDialog();
  // durable settlement 覆盖 transient：立刻拉一次；没看到对应 assistant 再 300ms 重试一次。
  const outcome = data && data.outcome && typeof data.outcome === 'object' ? data.outcome : {};
  const retry = function (attempt) {
    loadDialog({ quiet: true }).then(function () {
      const turn = Number.isFinite(data && data.turn) ? data.turn : null;
      const step = Number.isFinite(data && data.step) ? data.step : null;
      if (turn === null || attempt >= 2) return;
      const found = (state.dialog.messages || []).some(function (message) {
        return message && message.role === 'assistant' && message.turn === turn && (step === null || message.step === step);
      });
      if (!found) setTimeout(function () { retry(attempt + 1); }, 300);
    });
  };
  retry(outcome.kind === 'committed' ? 0 : 1);
}
function connectDialogStream(sessionId) {
  const s = dialogStreamOf();
  document.body.dataset.streamTarget = sessionId;
  if (typeof EventSource !== 'function') { fallbackToPolling('unsupported'); return; }
  if (s.es) {
    try { s.es.onerror = null; s.es.close(); } catch (e) { /* 忽略 */ }
    s.es = null;
  }
  if (s.pollTimer) { clearTimeout(s.pollTimer); s.pollTimer = null; }
  s.target = sessionId;
  s.endRetry = 0;
  streamBadge('connecting');
  let es;
  try {
    es = new EventSource(STREAM_PATH + '?sessionId=' + encodeURIComponent(sessionId));
  } catch (e) {
    fallbackToPolling(e);
    return;
  }
  s.es = es;
  es.addEventListener('open', function () {
    if (s.es !== es) return;
    s.fails = 0;
  });
  es.addEventListener('hello', function (event) {
    if (s.es !== es) return;
    s.fails = 0;
    s.suppressUntil = 0;
    let payload = null;
    try { payload = JSON.parse(event.data); } catch (e) { payload = null; }
    streamBadge('live');
    if (payload && payload.snapshot && payload.snapshot.attempt) applyLiveFrame(payload.snapshot.attempt);
    // 实时态下 durable 兜底拉取：8 秒一次（end/tick 会触发即时拉取）。
    if (s.pollTimer) clearTimeout(s.pollTimer);
    s.pollTimer = setTimeout(function () {
      s.pollTimer = null;
      if (s.kind === 'live' && !document.hidden) loadDialog({ quiet: true });
    }, STREAM_POLL_MS);
  });
  es.addEventListener('start', function (event) {
    if (s.es !== es) return;
    let payload = null;
    try { payload = JSON.parse(event.data); } catch (e) { payload = null; }
    applyLiveFrame({
      attemptId: payload && payload.attemptId,
      revision: payload && payload.revision,
      turn: payload && payload.turn,
      step: payload && payload.step,
      startedAt: payload && payload.startedAt,
      text: '',
      thinking: ''
    });
  });
  es.addEventListener('assistant', function (event) {
    if (s.es !== es) return;
    let payload = null;
    try { payload = JSON.parse(event.data); } catch (e) { payload = null; }
    applyLiveFrame(payload);
  });
  es.addEventListener('reset', function () {
    if (s.es !== es) return;
    state.dialog.live = null;
    renderDialog();
    scheduleTickPull();
  });
  es.addEventListener('end', function (event) {
    if (s.es !== es) return;
    let payload = null;
    try { payload = JSON.parse(event.data); } catch (e) { payload = null; }
    handleStreamEnd(payload);
  });
  es.addEventListener('tick', function () {
    if (s.es !== es) return;
    scheduleTickPull();
  });
  es.onerror = function () {
    if (s.es !== es) return;
    s.fails += 1;
    try { es.close(); } catch (e) { /* 忽略 */ }
    s.es = null;
    if (s.fails >= STREAM_FAIL_LIMIT) fallbackToPolling('es-error');
    else {
      streamBadge('poll');
      scheduleStreamRetry();
    }
  };
}
function ensureDialogStream() {
  // 不按 document.hidden 早退：隐藏状态由 visibilitychange 负责关流；首次加载即使隐藏也先连上，
  // 页面可见后再由事件补一次 durable（无头测试环境 hidden 恒为 true 时也能验证流式）。
  const sessionId = streamSessionId();
  const s = dialogStreamOf();
  // 退避窗口内不重连：避免 SSE 429/断线时每个 2s 轮询都重新发起连接（真机 console 已见风暴）。
  if (s.suppressUntil && Date.now() < s.suppressUntil) return;
  if (!sessionId) {
    document.body.dataset.streamError = 'no-session';
    if (s.kind !== 'off') closeDialogStream('no-session');
    return;
  }
  if (s.es && s.target === sessionId && (s.kind === 'live' || s.kind === 'connecting')) return;
  connectDialogStream(sessionId);
}
