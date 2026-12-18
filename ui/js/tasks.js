/* =====================================================================
 * 任务 / 事件（共享板同源只读）
 * ===================================================================== */
function tabSelect(id) {
  const tabs = [$('#tab-tasks'), $('#tab-events')];
  tabs.forEach(function (tab) {
    if (!tab) return;
    const selected = tab.id === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    if (panel) panel.hidden = !selected;
  });
}
function initBoardTabs() {
  const tabs = [$('#tab-tasks'), $('#tab-events')];
  tabs.forEach(function (tab, index) {
    if (!tab) return;
    tab.addEventListener('click', function () { tabSelect(tab.id); });
    tab.addEventListener('keydown', function (event) {
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      } else if (event.key === 'Home' || event.key === 'End') {
        next = event.key === 'Home' ? tabs[0] : tabs[tabs.length - 1];
      }
      if (next) {
        event.preventDefault();
        tabSelect(next.id);
        next.focus();
      }
    });
  });
}
function taskStateInfo(task) {
  const states = {
    queued:['排队中','awaiting'], claimed:['已领取','leased'], running:['执行中','leased'],
    canceling:['取消中','awaiting'], review:['待验收','awaiting'], done:['已完成','done'],
    canceled:['已取消','unknown'], failed:['执行失败','stale'], lost:['已失联','stale']
  };
  if (task?.butlerRun && Object.prototype.hasOwnProperty.call(states, task.butlerRun.status)) {
    const [text, cls] = states[task.butlerRun.status];
    return { text, cls };
  }
  const key = String((task && task.state) || 'unknown');
  const known = TASK_STATES[key];
  if (known) return known;
  const raw = (task && (task.lifecycle || key)) || 'unknown';
  return { text: '未知 · ' + raw, cls: 'unknown' };
}
/** 官方 TeamTaskView 的 ready/受阻 → 状态点类名（teamDot）。 */
function teamDot(task) {
  const status = Object.prototype.hasOwnProperty.call(TEAM_DOT, task.status) ? task.status : 'pending';
  if (status === 'pending' && task.ready === false) return 'warning';
  return TEAM_DOT[status];
}
/** 官方状态 + ready 的一句话说明（中文，不显示英文状态值）。 */
function teamStatusText(task) {
  const status = TEAM_STATUS[task.status] || ('未知 · ' + String(task.status || ''));
  if (task.status === 'pending') return task.ready === true ? status + ' · 可接手' : status + ' · 受阻';
  return status;
}
/** mesh 板缺哪一列：如实写"数据源不含"，不假装是空数组。 */
function unsupportedText(task, field) {
  const unsupported = Array.isArray(task.unsupported) ? task.unsupported : [];
  if (unsupported.indexOf(field) === -1) return '';
  return field === 'blockedBy'
    ? '数据源不含依赖（mesh 板没有 blockedBy 列）'
    : '数据源不含写域（mesh 板没有 writeScopes 列）';
}
function blockedByText(task) {
  const missing = unsupportedText(task, 'blockedBy');
  if (missing) return missing;
  const ids = Array.isArray(task.blockedBy) ? task.blockedBy : [];
  if (!ids.length) return '无';
  return ids.join('、') + (task.ready === true ? '（都已完成）' : '（有未完成，任务受阻）');
}
function writeScopesText(task) {
  const missing = unsupportedText(task, 'writeScopes');
  if (missing) return missing;
  const scopes = Array.isArray(task.writeScopes) ? task.writeScopes : [];
  return scopes.length ? scopes.join('、') : '无';
}
/** 0.6.0：任务卡上的告警小标记（命中时显示，点了跳到大管家对应告警卡）。 */
function taskAlertFlags(task) {
  const hits = alertsForTask(task && typeof task.id === 'string' ? task.id : '');
  if (!hits.length) return '';
  return hits.map(function (alert) {
    const severity = ALERT_SEVERITY[alert.severity] ? alert.severity : 'low';
    return '<span class="alert-flag sev-' + severity + '" role="button" tabindex="0" data-alert-jump="' + esc(alert.id) + '"' +
      ' title="跳到大管家告警：' + esc((alert.categoryLabel || alert.category) + ' · ' + (alert.why || '')) + '">' +
      '⚠ ' + esc(ALERT_SEVERITY[severity] || severity) + ' · ' + esc(alert.categoryLabel || alert.category) + '</span>';
  }).join('');
}
/**
 * 一条任务 → 列表项（0.5.0：叠加官方 TeamTaskView 字段）。
 * mesh 任务保持旧五态 pill；official 任务用官方 status + ready 文案。
 * @param {object} task 任务（mesh 行或 official 行）
 * @param {number} index 序号（用于 detail id）
 * @param {string} source 'mesh' | 'official'
 */
function taskItem(task, index, source) {
  const info = taskStateInfo(task);
  const official = source === 'official' || task.source === 'official';
  const detailId = 'task-detail-' + (official ? 'official' : 'mesh') + '-' + index;
  const run = !official && task.butlerRun;
  const owner = run ? run.harness + ' / ' + run.workspaceId : task.ownerName || task.owner || '—';
  const node = task.node || (official ? task.sessionTitle : '') || '—';
  const evidence = Number.isFinite(task.evidenceCount) ? task.evidenceCount + ' 条证据' : '证据 —';
  const acceptance = Array.isArray(task.acceptance) && task.acceptance.length
    ? task.acceptance.map(function (line) { return '<div class="row"><b>验收</b><span>' + esc(line) + '</span></div>'; }).join('')
    : '<div class="row"><b>验收</b><span>—</span></div>';
  const brief = task.brief || task.description
    ? '<div class="row"><b>说明</b><span>' + esc(task.brief || task.description) + '</span></div>'
    : '';
  const warnings = Array.isArray(task.writeScopeWarnings) ? task.writeScopeWarnings : [];
  const stateClass = official
    ? (task.status === 'in_progress' ? 'leased' : task.status === 'completed' ? 'done' : (task.status === 'pending' && task.ready === false ? 'stale' : 'unknown'))
    : info.cls;
  const stateText = official ? teamStatusText(task) : info.text;
  const readyText = task.status !== 'pending'
    ? '不适用（' + (TEAM_STATUS[task.status] || '未知') + '）'
    : (task.ready === true ? '是（依赖都已完成，可接手）' : '否（等依赖完成后才能接手）');
  const sourceTag = '<span class="src-tag ' + (official ? 'official' : '') + '">' + (official ? '官方' : 'mesh') + '</span>';
  const officialRows =
    (run
      ? '<div class="row"><b>大管家</b><span>' + esc(info.text) + ' · ' + esc(run.deviceId) + ' / ' + esc(run.workspaceId) + ' / ' + esc(run.harness) + '</span></div>' +
        '<div class="row"><b>执行编号</b><span>' + esc(run.runId) + '</span></div>' +
        (run.status === 'review' ? '<div class="row"><b>验收</b><span>请在大管家 Web 工作台核对报告并验收。</span></div>' : '')
      : '<div class="row"><b>官方视图</b><span>' + esc(teamStatusText(task)) + ' · 就绪：' + esc(readyText) + '</span></div>') +
    '<div class="row"><b>阻塞依赖</b><span>' + esc(blockedByText(task)) + '</span></div>' +
    '<div class="row"><b>写域</b><span>' + esc(writeScopesText(task)) + '</span></div>' +
    '<div class="row"><b>写域告警</b><span>' + (warnings.length ? warnings.map(function (line) { return esc(line); }).join('；') : '无') + '</span></div>' +
    '<div class="row"><b>数据来源</b><span>' + (official
      ? '官方 Agent Teams 投影（agentTeam，只读）· 会话 ' + esc(task.sessionId || '—')
      : '共享板 mesh（/task/list）') + '</span></div>';
  return '<li class="item">' +
    '<button class="item-row" type="button" aria-expanded="false" aria-controls="' + detailId + '">' +
      '<span class="st ' + stateClass + '"><i class="sd ' + teamDot(task) + ' st-dot" aria-hidden="true"></i>' + esc(stateText) + '</span>' +
      '<span class="item-main">' +
        '<span class="item-title">' + esc(task.title || task.subject || '(无标题)') + sourceTag + taskAlertFlags(task) + '</span>' +
        '<span class="item-meta"><code>' + esc(task.id || '—') + '</code> · ' + esc(owner) + ' · 节点 ' + esc(node) +
          ' · ' + esc(evidence) + ' · 更新 ' + esc(relTime(task.updatedAt)) + '</span>' +
      '</span>' +
      '<span class="chev" aria-hidden="true">▸</span>' +
    '</button>' +
    '<div class="item-detail" id="' + detailId + '" hidden>' +
      '<div class="row"><b>原始状态</b><span>' + esc((task.lifecycle || 'unknown') + (task.ackState ? ' · 回执 ' + task.ackState : '')) + '</span></div>' +
      (task.updatedAt ? '<div class="row"><b>更新时间</b><span>' + esc(fmtMs(task.updatedAt)) + '</span></div>' : '') +
      (Number.isFinite(task.leaseDeadline) ? '<div class="row"><b>租约到期</b><span>' + esc(fmtMs(task.leaseDeadline)) + '</span></div>' : '') +
      officialRows +
      acceptance + brief +
    '</div>' +
  '</li>';
}
function eventItem(event) {
  return '<li class="item evt">' +
    '<div class="evt-row">' +
      '<span class="evt-time">' + esc(fmtMs(event.at) || '—') + '</span>' +
      '<span class="evt-kind">' + esc(event.kind || 'event') + '</span>' +
      '<span class="evt-rel">' + esc(relTime(event.at)) + '</span>' +
    '</div>' +
    '<span class="evt-text">' + esc(event.text || '（无正文）') + '</span>' +
    '<span class="evt-meta">任务 ' + esc(event.task || '—') + ' · 节点 ' + esc(event.node || '—') + '</span>' +
  '</li>';
}
function setModuleHint(id, mock, text) {
  const el = $('#' + id);
  if (!el) return;
  el.textContent = text;
  el.className = 'hint' + (mock ? ' is-mock' : '');
}
function renderTasks() {
  const board = state.board;
  const list = $('#taskList');
  const empty = $('#taskEmpty');
  if (!list || !empty) return;
  let rows = null;
  if (board.kind === 'real') rows = Array.isArray(board.data.tasks) ? board.data.tasks : [];
  else if (board.kind === 'mock') rows = MOCK.tasks;
  else if (board.kind === 'unconfigured') rows = [];
  if (rows === null) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '载入中…';
    const count = $('#taskTabCount');
    if (count) count.textContent = '';
    return;
  }
  list.innerHTML = rows.map(function (row, i) { return taskItem(row, i, 'mesh'); }).join('');
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    empty.textContent = board.kind === 'unconfigured'
      ? '板未配置：profile 里给 dsh-html-panel 加 config.board.endpoint / token'
      : (board.kind === 'mock' ? 'mock 兜底 · ' + board.reason : '板上暂无任务');
  }
  const count = $('#taskTabCount');
  if (count) count.textContent = rows.length ? String(rows.length) : '';
}
function renderEvents() {
  const board = state.board;
  const list = $('#eventList');
  const empty = $('#eventEmpty');
  if (!list || !empty) return;
  let rows = null;
  if (board.kind === 'real') rows = Array.isArray(board.data.events) ? board.data.events : [];
  else if (board.kind === 'mock') rows = MOCK.events;
  else if (board.kind === 'unconfigured') rows = [];
  if (rows === null) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '载入中…';
    const count = $('#eventTabCount');
    if (count) count.textContent = '';
    return;
  }
  list.innerHTML = rows.map(eventItem).join('');
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    empty.textContent = board.kind === 'unconfigured'
      ? '板未配置，没有事件源'
      : (board.kind === 'mock' ? 'mock 兜底 · ' + board.reason : '暂无事件');
  }
  const count = $('#eventTabCount');
  if (count) count.textContent = rows.length ? String(rows.length) : '';
}
/**
 * 官方任务板（0.5.0）：只读渲染 `/api/board` 的 `official` 段。
 * 拿不到就明说「官方任务板不可用（原因）」，不拿 mesh 任务或 mock 数据冒充。
 */
function renderOfficial() {
  const board = state.board;
  const list = $('#officialList');
  const empty = $('#officialEmpty');
  const hint = $('#officialHint');
  const count = $('#officialCount');
  if (!list || !empty) return;
  const setHint = function (text) { if (hint) hint.textContent = text; };
  const setCount = function (text) { if (count) count.textContent = text; };
  if (board.kind === 'loading' || board.kind === 'mock') {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = board.kind === 'loading'
      ? '载入中…'
      : '官方任务板不可用（共享板接口整体不可达，官方投影随 api/board 一起返回：' + board.reason + '）';
    setHint('不可用');
    setCount('');
    return;
  }
  if (board.kind === 'unconfigured') {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '官方任务板不可用（共享板未配置：api/board 未返回 official 段）';
    setHint('不可用');
    setCount('');
    return;
  }
  const official = board.data && board.data.official ? board.data.official : null;
  if (official === null) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '官方任务板不可用（当前宿主 /api/board 没有 official 段：新版 Host 需重启 DSH 后生效）';
    setHint('待重启');
    setCount('');
    return;
  }
  if (official.available !== true) {
    list.innerHTML = '';
    empty.hidden = false;
    empty.textContent = '官方任务板不可用（' + String(official.reason || '原因未给出') + '）';
    setHint('不可用');
    setCount('');
    return;
  }
  const rows = Array.isArray(official.tasks) ? official.tasks : [];
  const teams = Array.isArray(official.teams) ? official.teams : [];
  const enabledTeams = teams.filter(function (team) { return team.enabled === true; }).length;
  list.innerHTML = rows.map(function (row, i) { return taskItem(row, i, 'official'); }).join('');
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    empty.textContent = enabledTeams === 0
      ? '官方任务板为空：本机活会话里没有开启团队模式（Team）的任务板'
      : '官方任务板为空：开启团队模式的会话里还没有共享任务';
  }
  setHint('只读 · ' + enabledTeams + ' 个团队' + (official.truncated === true ? ' · 已截断' : ''));
  setCount(rows.length ? String(rows.length) : '');
}
function renderBoardModule() {
  renderTasks();
  renderEvents();
  renderOfficial();
  renderBoardAction();
  renderChrome();
}
