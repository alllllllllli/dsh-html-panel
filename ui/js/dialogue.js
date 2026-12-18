/* =====================================================================
 * 0.9.1 点击修复：对话列表不再无条件整段重建。
 *
 * 旧行为（0.9.0）：renderDialog() 结尾一律 `list.innerHTML = html`，而它被
 * 每 DIALOG_POLL_MS(2 秒) 的轮询**无条件**调用，流式时 applyLiveFrame() 更是
 * **每一帧**都调一次。于是整棵对话列表（23 个节点 / 18 个 <details> / 4.8 万字符）
 * 每隔一小会儿被拆掉重造，实测单次 84–110ms 主线程长任务、帧间隔 133ms。
 * 后果：
 *   - mousedown → mouseup 之间目标节点被替换，浏览器不派发 click（「点了没反应」）；
 *   - 刚展开的 <details> 立刻被收回（看起来像点不动）；
 *   - 窄屏/DPR2 下重排更贵，卡顿更明显（主人机器就是这样）。
 * 修法（最小改动，三条）：
 *   1. durable 列表的 HTML 没变就**不写 DOM**；
 *   2. live 气泡是**独立节点**，逐帧只改它的文本，不动 durable 列表；
 *   3. 指针按住期间**推迟**任何列表重建，等松开再做 —— 保证 mousedown/mouseup 同目标。
 * ===================================================================== */
let dialogDurableHtml = null;   // 上次写进 #dialogList 的 durable HTML
/** 换绑/重置时强制下一次 renderDialog 重建 durable 列表并回收 live 节点。 */
function resetDialogRenderCache() {
  dialogDurableHtml = null;
  dialogLiveHtml = null;
  if (dialogLiveNode && dialogLiveNode.parentNode) dialogLiveNode.parentNode.removeChild(dialogLiveNode);
  dialogLiveNode = null;
  dialogRebuildPending = false;
}
let dialogLiveHtml = null;      // 上次写进 live 节点的内部 HTML
let dialogLiveNode = null;      // 当前 live 节点（article.live-row）
let dialogRebuildPending = false; // 按住指针期间被推迟的重建
let dialogPointerDown = false;  // 是否有指针正按着

/** 写 durable 列表：内容没变不写；按住指针时推迟。 */
function commitDialogList(list, durableHtml) {
  if (durableHtml !== dialogDurableHtml) {
    if (dialogPointerDown) { dialogRebuildPending = true; return; }
    list.innerHTML = durableHtml;
    dialogDurableHtml = durableHtml;
    dialogLiveNode = null;
    dialogLiveHtml = null;
  }
  syncDialogLiveNode(list);
}

/** 只更新 live 气泡这一个节点；durable 列表原样不动。 */
function syncDialogLiveNode(list) {
  const inner = liveBubbleInnerHtml();
  if (inner === '') {
    if (dialogLiveNode) {
      if (dialogLiveNode.parentNode) dialogLiveNode.parentNode.removeChild(dialogLiveNode);
      dialogLiveNode = null;
    }
    dialogLiveHtml = null;
    return;
  }
  if (inner === dialogLiveHtml && dialogLiveNode && dialogLiveNode.parentNode === list) return;
  if (!dialogLiveNode || dialogLiveNode.parentNode !== list) {
    const live = state.dialog.live || {};
    dialogLiveNode = document.createElement('article');
    dialogLiveNode.className = 'msg bot live-row';
    dialogLiveNode.setAttribute('data-live-attempt', live.attemptId || '');
    list.appendChild(dialogLiveNode);
  }
  dialogLiveNode.innerHTML = inner;
  dialogLiveHtml = inner;
}

/** 指针按下/松开：松开后把被推迟的重建补上。 */
function initDialogPointerGuard() {
  document.addEventListener('mousedown', function () { dialogPointerDown = true; }, true);
  document.addEventListener('mouseup', function () {
    dialogPointerDown = false;
    if (dialogRebuildPending) {
      dialogRebuildPending = false;
      renderDialog();
    }
  }, true);
}

function renderDialog() {
  const list = $('#dialogList');
  const empty = $('#dialogEmpty');
  if (!list || !empty) return;
  const dialog = state.dialog;
  const earlier = $('#loadEarlierWrap');
  const earlierHint = $('#loadEarlierHint');
  const earlierBtn = $('#loadEarlier');
  const pill = $('#pillDialog');

  let emptyText = '';
  if (dialog.kind === 'loading') {
    emptyText = '正在读取真实会话对话…';
  } else if (dialog.kind === 'missing') {
    emptyText = /404/.test(dialog.reason || '')
      ? '真实对话路由尚未加载（HTTP 404）。请检查桌面端插件是否启用，或先查看任务。'
      : '真实对话不可用：' + (dialog.reason || '数据源不可用');
  } else if (dialog.kind === 'unavailable') {
    emptyText = '对话不可用：' + (dialog.reason || '宿主未给出原因');
  } else if (dialog.messages.length === 0) {
    const counts = dialog.data && dialog.data.counts ? dialog.data.counts : null;
    emptyText = counts && counts.events === 0
      ? '该会话还没有消息。'
      : '这段窗口里没有可显示的消息（历史可能更早，或会话刚开始）。';
  }

  const welcome = $('#conversationWelcome');
  welcome.hidden = emptyText === '' || Boolean(dialog.live);
  if (!welcome.hidden) {
    const blocked = dialog.kind === 'missing' || dialog.kind === 'unavailable';
    $('#welcomeTitle').textContent = blocked ? '会话暂不可用' :
      (dialog.kind === 'loading' ? '正在连接大管家' : '今天要处理什么？');
    $('#welcomeRefresh').hidden = dialog.kind === 'loading';
  }
  if (emptyText !== '' && !dialog.live) {
    empty.hidden = false;
    empty.textContent = emptyText;
    dialogDurableHtml = '';
    dialogLiveHtml = null;
    dialogLiveNode = null;
    if (list.innerHTML !== '') list.innerHTML = '';
  } else {
    empty.hidden = true;
    let html = '';
    if (dialog.data && dialog.data.degraded && dialog.data.degraded.reason) {
      html += '<p class="dialog-note">数据缺口：' + esc(String(dialog.data.degraded.reason).slice(0, 200)) + '</p>';
    }
    let previousMs = null;
    dialog.messages.forEach(function (message) {
      const ms = message && message.time ? new Date(message.time).getTime() : Number.NaN;
      const gap = Number.isFinite(ms) && Number.isFinite(previousMs) ? Math.abs(ms - previousMs) : Infinity;
      if (!Number.isFinite(previousMs) || gap >= 5 * 60 * 1000) {
        const date = Number.isFinite(ms) ? new Date(ms) : null;
        const label = date
          ? (date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + fmtClock(message.time)
          : '';
        html += '<div class="dlg-sep"><span>' + esc(label) + '</span></div>';
      }
      if (Number.isFinite(ms)) previousMs = ms;
      html += dialogMessageHtml(message);
    });
    // 0.9.1：live 气泡不再拼进 durable HTML —— 它是独立节点，逐帧只改它。
    commitDialogList(list, html);
  }

  // 真实对话：默认贴底（最新消息可见）；用户往上翻时保留位置，不抢滚动。
  const thread = $('#thread');
  if (thread && (emptyText === '' || dialog.live) && state.dialog.stickBottom !== false) {
    thread.scrollTop = thread.scrollHeight;
  }

  const showEarlier = dialog.kind === 'real' && dialog.hasMore === true;
  if (earlier) earlier.hidden = !showEarlier;
  if (earlierBtn) earlierBtn.disabled = dialog.paging === true;
  if (earlierHint) {
    earlierHint.textContent = dialog.paging
      ? '载入更早消息…'
      : (showEarlier ? '已加载 ' + dialog.messages.length + ' 条（按 seq 去重合并）' : '');
  }
  if (pill) {
    if (dialog.kind === 'real' && dialog.data) {
      const counts = dialog.data.counts || {};
      pill.textContent = '消息 ' + (Number.isFinite(counts.messages) ? counts.messages : dialog.messages.length) +
        ' · 工具 ' + (Number.isFinite(counts.tools) ? counts.tools : 0) +
        (dialog.hasMore ? ' · 可向上翻' : '');
    } else if (dialog.kind === 'loading') {
      pill.textContent = '对话载入中…';
    } else {
      pill.textContent = '对话不可用';
    }
  }
  // 0.9.8：轨迹 tab 可见时跟着对话数据一起刷新（隐藏时不白算）。
  const trajBox = $('#traceTrajectory');
  if (trajBox && !trajBox.hidden) renderTrajectory();
  // 永续常驻：恢复该会话的滚动位置 → 未读徽标 → 若正在看且贴底则记游标（清零未读）。
  applyPendingScroll();
  updateUnreadBadge();
  maybeMarkSeen();
  updateUnreadBadge();
}

/* ---------- 右栏交互：折叠 / 选中上级路径 / tooltip ---------- */
const tip = $('#tip');
let tipNode = null;
function hideTip() {
  if (!tip) return;
  tip.classList.remove('show');
  tipNode = null;
}
function tipRow(key, value, mono) {
  const row = document.createElement('div');
  row.className = 'tip-r';
  const k = document.createElement('span');
  k.className = 'k';
  k.textContent = key;
  const v = document.createElement('span');
  v.className = 'v' + (mono ? ' mono' : '');
  v.textContent = value;
  row.appendChild(k);
  row.appendChild(v);
  return row;
}
function fillTip(node) {
  if (!tip) return;
  const data = node.dataset;
  tip.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'tip-t';
  const level = document.createElement('span');
  level.className = 'tip-lv';
  level.textContent = data.level || '';
  const name = document.createElement('span');
  name.textContent = data.name || '';
  title.appendChild(level);
  title.appendChild(name);
  tip.appendChild(title);
  tip.appendChild(tipRow('设备', data.device || '—', true));
  tip.appendChild(tipRow('状态', data.status || '—'));
  tip.appendChild(tipRow('任务', data.task || '—'));
  tip.appendChild(tipRow('开始', data.start || '—', true));
  if (data.mode) tip.appendChild(tipRow('子代理模式', SUBAGENT_MODE[data.mode] || '未知'));
  if (data.childSession) tip.appendChild(tipRow('子会话', data.childSession, true));
  if (data.parentSession) tip.appendChild(tipRow('父会话', data.parentSession, true));
  tip.classList.add('show');
}
function initTierInteractions() {
  const tree = $('#tree');
  const scroll = $('#hierScroll');
  if (tree) {
    tree.addEventListener('click', function (event) {
      const fold = event.target.closest('.fold');
      if (fold) {
        event.stopPropagation();
        const node = fold.closest('.node');
        if (!node) return;
        const collapsed = node.classList.toggle('collapsed');
        fold.setAttribute('aria-expanded', String(!collapsed));
        hideTip();
        return;
      }
      const head = event.target.closest('.head');
      if (!head) { state.tierSelectedId = ''; applyTierSelection(); renderThreeQuestions(); return; }
      const node = head.parentElement;
      if (!node) return;
      const id = node.getAttribute('data-id') || '';
      state.tierSelectedId = state.tierSelectedId === id ? '' : id;
      applyTierSelection();
      renderThreeQuestions();
    });
    tree.addEventListener('keydown', function (event) {
      if (!event.target.classList || !event.target.classList.contains('head')) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.target.click();
      }
    });
  }
  if (scroll && tip) {
    scroll.addEventListener('mousemove', function (event) {
      const node = event.target.closest ? event.target.closest('.node') : null;
      if (!node) { hideTip(); return; }
      if (node !== tipNode) {
        tipNode = node;
        fillTip(node);
      }
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      let x = event.clientX + 16;
      let y = event.clientY + 18;
      if (x + w > window.innerWidth - 10) x = event.clientX - w - 16;
      if (y + h > window.innerHeight - 10) y = event.clientY - h - 14;
      tip.style.left = Math.max(8, x) + 'px';
      tip.style.top = Math.max(8, y) + 'px';
    });
    scroll.addEventListener('mouseleave', hideTip);
    scroll.addEventListener('scroll', hideTip, { passive: true });
  }
}

/* ---------- 窄屏抽屉 ---------- */
function openDrawer() {
  document.body.classList.add('drawer');
  var mask = $('#mask');
  if (mask) { mask.hidden = false; mask.setAttribute('aria-hidden', 'false'); }
  const btn = $('#drawerBtn');
  if (btn) btn.setAttribute('aria-expanded', 'true');
  hideTip();
}
function closeDrawer() {
  document.body.classList.remove('drawer');
  var mask = $('#mask');
  if (mask) { mask.hidden = true; mask.setAttribute('aria-hidden', 'true'); }
  const btn = $('#drawerBtn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}
function initDrawer() {
  const drawerBtn = $('#drawerBtn');
  const headBtn = $('#headHierBtn');
  const hierClose = $('#hierClose');
  const mask = $('#mask');
  if (drawerBtn) drawerBtn.addEventListener('click', openDrawer);
  if (headBtn) headBtn.addEventListener('click', openDrawer);
  if (hierClose) hierClose.addEventListener('click', closeDrawer);
  if (mask) mask.addEventListener('click', closeDrawer);
  window.addEventListener('resize', function () {
    if (window.innerWidth > 1200) closeDrawer();
  });
}

/* ---------- 对话 / 轨迹 tab ---------- */
function selectDialogueTab(name) {
  const tabs = [$('#tab-dialogue'), $('#tab-trajectory')];
  tabs.forEach(function (tab) {
    if (!tab) return;
    const on = tab.getAttribute('data-tab') === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
  });
  const dialogue = $('#traceDialogue');
  const trajectory = $('#traceTrajectory');
  if (dialogue) dialogue.hidden = name === 'trajectory';
  if (trajectory) trajectory.hidden = name !== 'trajectory';
  const thread = $('#thread');
  if (name === 'trajectory') {
    // 0.9.8：轨迹用页面已有数据即时渲染；进入时回到顶部（对话可能已翻到底部）。
    renderTrajectory();
    if (thread) thread.scrollTop = 0;
  } else if (thread) {
    // 切回对话：走一次 renderDialog 恢复贴底（内容没变不会重建 DOM，展开态不受影响）。
    renderDialog();
  }
  // 永续常驻：记住大管家页的页签（对话 / 轨迹）。
  restoreWrite(RESTORE_KEYS.tab, name === 'trajectory' ? 'trajectory' : 'dialogue');
  // 1.2.0：切到轨迹 tab → 真正销毁 iframe（不看就不占资源）；切回对话 → 重建并重新定位会话。
  officialEnsureFrame();
  officialApplyMode();
  officialSyncShell();
  hideTip();
}
function initDialogueTabs() {
  const tabs = [$('#tab-dialogue'), $('#tab-trajectory')];
  tabs.forEach(function (tab) {
    if (!tab) return;
    tab.addEventListener('click', function () { selectDialogueTab(tab.getAttribute('data-tab')); });
  });
}

/* ---------- 0.7.0：会话选择器 / 加载更早消息 ---------- */
function initButlerDialog() {
  const pick = $('#sessionPick');
  if (pick) pick.addEventListener('change', function () {
    const target = pick.value || '';
    // 永续常驻：离开当前会话前先记滚动位置；手动选择写进 storage（重开恢复）。
    saveScrollNow();
    restoreWrite(RESTORE_KEYS.session, target);
    restorePendingSession = '';
    state.restore.appliedFor = '';
    // 1.2.0：官方视图 live 时，切会话 = 写共享 localStorage 的 dsh.sessions.current + 重载 iframe，
    // 并校验官方标题；失败如实提示「切换未确认」。自绘对话流只做兜底，不在这里重建。
    if (state.official && state.official.mode === 'live') {
      officialSwitchSession(target);
      return;
    }
    // 兜底/加载中：照旧走自绘对话流；顺手把选择写进官方 localStorage，等官方视图下次加载时对齐。
    officialWriteCurrentSession(target);
    closeDialogStream('switch');
    state.dialog = resetDialogState({ target: target, stream: null });
    renderDialog();
    renderDialogHeader();
    loadDialog();
  });
  const earlier = $('#loadEarlier');
  if (earlier) earlier.addEventListener('click', function () {
    state.dialog.stickBottom = false;
    loadEarlierDialog();
  });
  // 用户手动往上翻就不抢滚动；回到底部附近再恢复贴底。滚动位置按会话记住。
  const thread = $('#thread');
  if (thread) thread.addEventListener('scroll', function () {
    state.dialog.stickBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    scheduleScrollSave();
    maybeMarkSeen();
    updateUnreadBadge();
  });
  // 关页面/刷新前尽量落一次滚动位置（debounce 之外的兜底）。
  window.addEventListener('pagehide', saveScrollNow);
}
