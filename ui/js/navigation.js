/* =====================================================================
 * 导航：五页切换（大管家 / 任务 / 集群 / 记忆 / 设置）
 * ===================================================================== */
const PAGES = ['butler', 'tasks', 'cluster', 'memory', 'settings'];
function setPage(name) {
  if (PAGES.indexOf(name) === -1) name = 'butler';
  state.page = name;
  PAGES.forEach(function (page) {
    const section = document.getElementById('page-' + page);
    if (section) section.hidden = page !== name;
  });
  Array.prototype.forEach.call(document.querySelectorAll('.nav-item[data-page]'), function (btn) {
    const active = btn.getAttribute('data-page') === name;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  hideTip();
  markState(); // 0.6.0：切页后也把当前页同步到 body.dataset（无头自检/调试用）
  // 永续常驻：记住当前页（刷新 / 重开回到同一页）；回到大管家时按需清零未读。
  restoreWrite(RESTORE_KEYS.page, name);
  // 1.2.0：离开大管家页 → 真正销毁 iframe（第二个客户端订阅立刻降回一个）；回来再重建。
  officialEnsureFrame();
  officialApplyMode();
  officialSyncShell();
  if (name === 'butler') maybeMarkSeen();
  // 1.3.0：进入设置页时按需刷新一次网络路线（不常驻轮询；「测试」按钮自己轮询）。
  if (name === 'settings') { loadRoute({ quiet: true }); loadFrp({ quiet: true }); }
  updateUnreadBadge();
}
function initNav() {
  Array.prototype.forEach.call(document.querySelectorAll('.nav-item[data-page]'), function (btn) {
    btn.addEventListener('click', function () {
      const name = btn.getAttribute('data-page');
      setPage(name);
      // 「切到该页后清零」：明确点进大管家 = 已在看，未读直接归零（滚到底由 maybeMarkSeen 处理）。
      if (name === 'butler') markDialogSeen();
    });
  });
  const note = $('#restoreNote');
  if (note) note.addEventListener('click', hideRestoreNote);
}

/**
 * 初始化恢复：页 / 页签 / 状态条展开态 / 手动会话 / 滚动位置 / 对话游标。
 * 恢复目标失效 → 纯函数给原因，这里回退默认并 showRestoreNote() 说明（不静默吞）。
 */
function restorePanelState() {
  const reasons = [];
  const page = RESTORE_PURE.parsePage(restoreRead(RESTORE_KEYS.page));
  if (page.reason) reasons.push(page.reason);
  const tab = RESTORE_PURE.parseTab(restoreRead(RESTORE_KEYS.tab));
  if (tab.reason) reasons.push(tab.reason);
  const bar = RESTORE_PURE.parseStatusBar(restoreRead(RESTORE_KEYS.statusBar));
  if (bar.reason) reasons.push(bar.reason);
  state.restore = {
    cursors: RESTORE_PURE.parseCursors(restoreRead(RESTORE_KEYS.cursors)),
    scroll: RESTORE_PURE.parseScroll(restoreRead(RESTORE_KEYS.scroll)),
    appliedFor: ''
  };
  setPage(page.value);
  try { selectDialogueTab(tab.value); } catch (error) { reasons.push('页签恢复失败：' + shortReason(error)); }
  try { setStatusBarExpanded(bar.value); } catch (error) { reasons.push('状态条恢复失败：' + shortReason(error)); }
  // 会话：先按记录设目标（等会话清单回来再校验），空字符串 = 自动绑定。
  const session = RESTORE_PURE.resolveSession(restoreRead(RESTORE_KEYS.session), null);
  restorePendingSession = session.pending ? session.value : '';
  if (session.value !== '') state.dialog.target = session.value;
  if (reasons.length) showRestoreNote(reasons.join('；'));
  updateUnreadBadge();
  markState();
}
