/** 绑定写通道交互：状态条展开、输入框 Enter、发送确认、重建按钮。 */
function initWriteChannel() {
  const toggle = $('#statusToggle');
  if (toggle) toggle.addEventListener('click', function () { setStatusBarExpanded(!state.statusBar.expanded); });
  const prompt = $('#prompt');
  if (prompt) prompt.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      openSayConfirm();
    }
  });
  const send = $('#sendBtn');
  if (send) send.addEventListener('click', function () { openSayConfirm(); });
  const cancel = $('#confirmCancel');
  if (cancel) cancel.addEventListener('click', closeSayConfirm);
  const ok = $('#confirmSend');
  if (ok) ok.addEventListener('click', function () { void sendButlerSay(); });
  const mask = $('#confirmMask');
  if (mask) mask.addEventListener('click', function (event) { if (event.target === mask) closeSayConfirm(); });
  const rebuild = $('#rebuildBtn');
  if (rebuild) rebuild.addEventListener('click', function () { void rebuildButlerSession(); });
}
function runNewSession() { return callClient('new-session'); }
function runDispatch() { return callClient('dispatch'); }
function runDispatchDraft() { return callClient('dispatch-draft'); }
function runOpenBoard() {
  const board = state.board;
  if (board.kind === 'real' && board.data && board.data.source && typeof board.data.source.origin === 'string') {
    const origin = board.data.source.origin;
    if (openExternal(origin)) return { ok: true, detail: '已在新标签页打开共享板 ' + origin + '（只读任务接口）' };
    return { ok: false, code: 'popup-blocked', reason: '浏览器拦截了新窗口，未能打开 ' + origin, link: { href: origin, label: '手动打开共享板' } };
  }
  if (board.kind === 'unconfigured') {
    return { ok: false, unsupported: true, code: 'board-not-configured', reason: '共享板未配置：profile 里给 dsh-html-panel 加 config.board.endpoint 后看板才有地址。' };
  }
  if (board.kind === 'mock') {
    return { ok: false, code: 'board-unreachable', reason: '共享板不可达：' + (board.reason || 'api/board 未给出原因') };
  }
  return { ok: false, code: 'board-loading', reason: '共享板数据还没载入完成，稍后再点。' };
}
/** 记忆探测：先让宿主真探测 OpenViking，可达才打开，不可达回原因。 */
async function runOpenMemory() {
  state.memory = { kind: 'probing' };
  renderMemory();
  const probe = await postAction('probe-memory');
  if (!probe || probe.ok !== true) {
    state.memory = { kind: 'fail', reason: (probe && probe.reason) || 'OpenViking 探测失败' };
    renderMemory();
    return {
      ok: false,
      unsupported: !!(probe && probe.code === 'action-route-missing'),
      code: (probe && probe.code) || 'memory-unreachable',
      reason: (probe && probe.reason) || 'OpenViking 探测失败'
    };
  }
  const url = probe.url;
  if (openExternal(url)) {
    state.memory = { kind: 'ok', origin: probe.origin, latencyMs: probe.latencyMs };
    renderMemory();
    return { ok: true, detail: '已在新标签页打开 OpenViking Studio（' + probe.origin + '，探测 ' + probe.latencyMs + 'ms）' };
  }
  state.memory = { kind: 'ok', origin: probe.origin, latencyMs: probe.latencyMs };
  renderMemory();
  return { ok: false, code: 'popup-blocked', reason: '浏览器拦截了新窗口，未能打开 ' + url, link: { href: url, label: '手动打开 OpenViking Studio' } };
}
async function runLatestReport() {
  const result = await postAction('latest-report');
  if (!result || result.ok !== true) {
    return {
      ok: false,
      unsupported: !!(result && result.code === 'action-route-missing'),
      code: (result && result.code) || 'report-failed',
      reason: (result && result.reason) || '读取最新报告失败'
    };
  }
  showReport(result);
  const file = result.file || {};
  const suffix = result.truncated === true ? '，仅显示前 64 KB' : '';
  return {
    ok: true,
    detail: '已读取 ' + (file.name || '报告') + '（' + fmtBytes(file.size) + '，更新于 ' + fmtMs(file.mtime) + suffix + '），内容显示在下方「最新报告」',
    hint: { action: 'open-reports-folder', label: '在资源管理器中打开报告目录' }
  };
}
function runOpenReportsFolder() { return postAction('open-reports-folder'); }
function runRestart() {
  return { ok: false, unsupported: true, code: 'red-line', reason: '红线：面板不允许重启、结束或接管 DSH 进程。' };
}
const ACTION_RUNNERS = {
  'new-session': runNewSession,
  'dispatch': runDispatch,
  'dispatch-draft': runDispatchDraft,
  'board': runOpenBoard,
  'notes': runOpenMemory,
  'latest-report': runLatestReport,
  'open-reports-folder': runOpenReportsFolder,
  'restart-dsh': runRestart
};
/** 报告预览：把宿主读到的真实内容渲染到 #reportPanel。 */
function showReport(result) {
  const panel = $('#reportPanel');
  if (!panel) return;
  const file = result.file || {};
  $('#reportMeta').textContent = (file.name || '报告') + ' · ' + (file.mtime ? fmtMs(file.mtime) : '—') + ' · ' + fmtBytes(file.size) + (result.truncated === true ? ' · 截断' : '');
  $('#reportContent').textContent = typeof result.content === 'string' ? result.content : '';
  panel.hidden = false;
}
function receiptMessage(result) {
  if (!result) return '无结果';
  if (result.ok === true) return String(result.detail || '成功');
  return String(result.reason || '失败（未给出原因）');
}
async function fireAction(id) {
  if (!id || !ACTION_RUNNERS[id]) return;
  const receipt = addReceipt(id, 'pending', '执行中…');
  let result;
  try {
    result = await ACTION_RUNNERS[id]();
  } catch (error) {
    result = { ok: false, code: 'action-exception', reason: '动作异常：' + shortReason(error) };
  }
  updateReceipt(receipt, result);
  const stateText = result && result.ok === true ? '成功' : (result && result.unsupported === true ? '暂不支持' : '失败');
  toast(actionLabel(id) + '：' + stateText + ' · ' + receiptMessage(result).slice(0, 60));
}
function initActions() {
  renderActions();
  renderReceipts();
  const closeReport = $('#closeReport');
  if (closeReport) closeReport.addEventListener('click', function () { $('#reportPanel').hidden = true; });
  const clear = $('#clearReceipt');
  if (clear) clear.addEventListener('click', function () {
    receipts.length = 0;
    renderReceipts();
    toast('动作回执已清空');
  });
  // 0.8.0：底部输入框/发送按钮的绑定在 initWriteChannel()（只发专属会话 + 二次确认）。
  const memoryProbe = $('#memoryProbe');
  if (memoryProbe) memoryProbe.addEventListener('click', function () { fireAction('notes'); });
  // 永续常驻：今日归档只读浮层（数据按需拉，未加载时说明「暂无归档」）。
  const digestBtn = $('#digestBtn');
  if (digestBtn) digestBtn.addEventListener('click', openDigest);
  const closeDigestBtn = $('#closeDigest');
  if (closeDigestBtn) closeDigestBtn.addEventListener('click', closeDigest);
}
