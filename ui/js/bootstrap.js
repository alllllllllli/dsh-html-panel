/* =====================================================================
 * 初始化
 * ===================================================================== */
function refreshAll() {
  loadCluster();
  loadBoard();
  loadHost();
  loadTiers();
  loadAlerts();
  loadButler();
  loadDialog();
  loadContinuity();
  loadContext();
  loadRoute({ quiet: true });
  loadFrp({ quiet: true });
}
function setDatasetFlag(kind, value) {
  try { document.body.dataset[kind] = value; } catch (error) { /* 旧内核无 dataset 也不影响功能 */ }
}
function markState() {
  setDatasetFlag('cluster', state.cluster.kind);
  setDatasetFlag('board', state.board.kind);
  setDatasetFlag('host', state.host.kind);
  setDatasetFlag('tiers', state.tiers.kind);
  setDatasetFlag('alerts', state.alerts.kind);
  setDatasetFlag('butler', state.butler.kind);
  setDatasetFlag('dialog', state.dialog.kind);
  setDatasetFlag('write', state.write.available === true ? 'on' : 'off');
  setDatasetFlag('statusbar', state.statusBar.expanded ? 'expanded' : 'collapsed');
  setDatasetFlag('page', state.page);
  setDatasetFlag('official', state.official && state.official.mode ? state.official.mode : 'loading');
  setDatasetFlag('route', state.route.kind);
  setDatasetFlag('frp', state.frp.kind);
}

/* 0.9.1：逐项隔离初始化——任何一步抛错只记红条，不掐断后面的监听器/数据加载。 */
window.__panelBootLog = [];
function safeStep(label, fn) {
  try { fn(); window.__panelBootLog.push(label + ':ok'); return true; }
  catch (error) {
    window.__panelBootLog.push(label + ':fail');
    if (window.__panelReportError) window.__panelReportError('init ' + label, error);
    return false;
  }
}
safeStep('initNav', initNav);
safeStep('initWorkspace', initWorkspace);
safeStep('restorePanelState', restorePanelState);
safeStep('initActions', initActions);
safeStep('initWriteChannel', initWriteChannel);
safeStep('initComposerModel', initComposerModel);
safeStep('initBoardTabs', initBoardTabs);
safeStep('initDialogueTabs', initDialogueTabs);
safeStep('initButlerDialog', initButlerDialog);
safeStep('initButlerSessionActions', initButlerSessionActions);
safeStep('initOfficialView', initOfficialView);
safeStep('initTodos', initTodos);
safeStep('initRouteSettings', initRouteSettings);
safeStep('initFrpSettings', initFrpSettings);
safeStep('initTierInteractions', initTierInteractions);
safeStep('initDrawer', initDrawer);
safeStep('initDialogPointerGuard', initDialogPointerGuard);
safeStep('resetDrawer', function () {
  document.body.classList.remove('drawer');
  var mask = document.getElementById('mask');
  if (mask) { mask.hidden = true; mask.setAttribute('aria-hidden', 'true'); }
  var drawerBtn = document.getElementById('drawerBtn');
  if (drawerBtn) drawerBtn.setAttribute('aria-expanded', 'false');
});
safeStep('renderTopology', function () { renderTopology(mockView()); });
safeStep('setTopoBadge', function () { setTopoBadge('loading', '真实数据载入中…', ''); });
safeStep('renderButler', renderButler);
safeStep('renderDialog', renderDialog);
safeStep('renderMemory', renderMemory);
safeStep('renderChrome', renderChrome);
safeStep('renderRoute', renderRoute);
safeStep('renderBoardModule', renderBoardModule);
safeStep('renderThreeQuestions', renderThreeQuestions);
safeStep('renderHostModule', renderHostModule);
safeStep('renderContinuity', renderContinuity);
safeStep('renderContext', renderContext);
safeStep('markState', markState);

const refreshBtn = $('#refreshBtn');
if (refreshBtn) refreshBtn.addEventListener('click', function () {
  refreshAll();
  toast('已请求刷新：链路 / 共享板 / 本机 / 层级 / 会话 / 对话');
});
const taskList = $('#taskList');
if (taskList) {
  taskList.addEventListener('click', function (event) {
    const jump = event.target.closest('[data-alert-jump]');
    if (jump) {
      event.preventDefault();
      jumpToAlert(jump.getAttribute('data-alert-jump'));
      return;
    }
    const button = event.target.closest('.item-row');
    if (button) toggleItem(button);
  });
  taskList.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const jump = event.target.closest('[data-alert-jump]');
    if (!jump) return;
    event.preventDefault();
    jumpToAlert(jump.getAttribute('data-alert-jump'));
  });
}
document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape') {
    closeDrawer();
    hideTip();
    closeSayConfirm();
    closeModelMenu();
    closeDigest();
  }
});
refreshAll();
setInterval(function () {
  if (document.hidden) return;       // 页面隐藏时跳过这一轮，回来还有上一次真实数据
  loadCluster();
  loadBoard();
  loadHost();
  loadAlerts();
  loadContext();
}, POLL_MS);
/* 永续常驻：常驻时长/重建次数 60 秒一次（只更新一行小标签，404 时保持「未知」不刷屏）。 */
setInterval(function () {
  if (document.hidden) return;
  loadContinuity();
}, 60000);
setInterval(function () {
  if (document.hidden) return;
  loadTiers();
}, TIERS_POLL_MS);
/* 0.7.0：右栏真实状态（M0）10 秒；中栏真实对话（M1）2 秒，只在「大管家」页且已有可用数据时轮询。
 * 0.9.0：SSE 实时态下 durable 兜底降到 8 秒（end/tick 仍会立即触发），SSE 不可用时保持 2 秒。 */
setInterval(function () {
  if (document.hidden) return;
  loadButler();
}, BUTLER_POLL_MS);
setInterval(function () {
  if (document.hidden) return;
  if (state.dialog.kind !== 'real') return;
  const stream = state.dialog.stream || freshDialogStream();
  // 不在大管家页时也要低频拉一次对话：否则 nav「大管家」的未读徽标永远停在离开时那一刻。
  const away = state.page !== 'butler';
  const interval = away ? 8000 : (stream.kind === 'live' ? STREAM_POLL_MS : DIALOG_POLL_MS);
  const now = Date.now();
  if (now - (stream.lastPollAt || 0) < interval) return;
  stream.lastPollAt = now;
  loadDialog({ quiet: true });
  // 1.2.0：官方视图可见 = 正在看这段会话 → 未读清零（不再依赖自绘列表滚到底）。
  if (officialViewVisible()) maybeMarkSeen();
}, DIALOG_POLL_MS);
/* 0.9.0：页面隐藏关 SSE（省连接/CPU），可见时重连 + 静默补一次 durable。 */
document.addEventListener('visibilitychange', function () {
  if (document.hidden) {
    closeDialogStream('hidden');
    return;
  }
  if (state.page === 'butler' && state.dialog.kind === 'real') {
    dialogStreamOf().suppressUntil = 0;
    loadDialog({ quiet: true }).then(function () { ensureDialogStream(); });
  }
});
