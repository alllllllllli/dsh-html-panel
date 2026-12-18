/* =====================================================================
 * 大管家页顶部「三问」条（0.5.0，官方 docs/005-panel.md 信息架构）
 *
 * 1) 是否需要我   2) 系统是否健康   3) 这件事的历史
 * 官方原则落到实现：
 *   - 健康/空态不占位：没有内容就 hidden，三条都空就整条 hidden；
 *   - 每行说「在等谁、要什么」；
 *   - 计数 = 列表长度（不是另算的数字）。
 * 数据只来自已加载的真实接口；不可用就写不可用，不编。
 * ===================================================================== */
function tqFill(blockId, countId, listId, rows) {
  const block = document.getElementById(blockId);
  const list = document.getElementById(listId);
  const count = document.getElementById(countId);
  if (!block || !list) return 0;
  if (!rows.length) {
    block.hidden = true;
    list.innerHTML = '';
    if (count) count.textContent = '0';
    return 0;
  }
  block.hidden = false;
  list.innerHTML = rows.map(function (row) {
    return '<li class="tq-li"><span class="tq-who">在等 <b>' + esc(row.wait) + '</b></span>' +
      '<span class="tq-want">要 ' + esc(row.want) + '</span></li>';
  }).join('');
  if (count) count.textContent = String(rows.length);
  return rows.length;
}

/* ---------- 0.6.0：TRAIL 告警（第一问的主渲染路径） ---------- */
/** 告警数据（模块真实可用时）；否则 null。 */
function alertsData() {
  const alerts = state.alerts;
  return alerts.kind === 'real' && alerts.data ? alerts.data : null;
}
/** 告警卡 DOM id：只留安全字符（同一条告警稳定可寻址，跳转用）。 */
function alertDomId(alert) {
  return 'alert-card-' + String(alert && alert.id ? alert.id : 'unknown').replace(/[^A-Za-z0-9_-]/g, '-');
}
/** 一条任务命中的告警（subjectId 命中，或在 relatedIds 里）。 */
function alertsForTask(taskId) {
  const data = alertsData();
  if (!data || typeof taskId !== 'string' || taskId === '') return [];
  return (Array.isArray(data.alerts) ? data.alerts : []).filter(function (alert) {
    if (!alert || alert.subjectType !== 'task') return false;
    if (alert.subjectId === taskId) return true;
    return Array.isArray(alert.relatedIds) && alert.relatedIds.indexOf(taskId) !== -1;
  });
}
/** 官方任务板里「可认领但没负责人」的任务（告警不覆盖官方卡，这里单独补一行）。 */
function officialClaimable() {
  if (state.board.kind !== 'real' || !state.board.data) return [];
  const official = state.board.data.official;
  if (!official || official.available !== true || !Array.isArray(official.tasks)) return [];
  return official.tasks.filter(function (task) {
    return task && task.status === 'pending' && task.ready === true && !task.ownerName && !task.ownerId;
  });
}
/** 告警降级原因（数据源覆盖不完整时给页面看，最多显示 2 条）。 */
function alertsCoverageReasons() {
  const data = alertsData();
  if (!data || !data.degraded || !Array.isArray(data.degraded.reasons)) return [];
  return data.degraded.reasons.filter(function (reason) { return typeof reason === 'string' && reason !== ''; });
}
/** 一条告警 → 告警卡（严重度颜色 + 中文类目 + 为什么 + 建议动作 + 证据字段）。 */
function alertCardHtml(alert) {
  const severity = ALERT_SEVERITY[alert.severity] ? alert.severity : 'low';
  const evidence = Array.isArray(alert.evidence) ? alert.evidence : [];
  const evidenceHtml = evidence.length
    ? evidence.map(function (line) { return '<span class="mono">' + esc(line) + '</span>'; }).join(' · ')
    : '（接口未给证据字段）';
  return '<li class="alert-card sev-' + severity + '" id="' + alertDomId(alert) + '" tabindex="-1">' +
    '<div class="al-top">' +
      '<span class="al-sev ' + severity + '">' + esc(ALERT_SEVERITY[severity] || severity) + '</span>' +
      '<span class="al-cat" title="TRAIL 类目 id：' + esc(alert.category) + '">' + esc(alert.categoryLabel || alert.category) + '</span>' +
      '<span class="al-subject">' + esc(alert.subject || '') + '</span>' +
    '</div>' +
    '<p class="al-why">' + esc(alert.why || '') + '</p>' +
    '<p class="al-fix">建议：' + esc(alert.suggestion || '—') + '</p>' +
    '<p class="al-evi">证据：' + evidenceHtml + '</p>' +
  '</li>';
}
/**
 * 第一问（告警模式）：高/中 → 「需要你：N 条」可展开告警卡；无 → 明说没有异常；
 * 低优先级单独折叠，不占「需要你」的计数。返回需要人处理的条数（0 时也占 1 行，
 * 让整条三问栏出现并显示「当前没有需要你处理的异常」）。
 */
function renderNeedsAlerts() {
  const block = document.getElementById('tqNeeds');
  const list = document.getElementById('tqNeedsList');
  const count = document.getElementById('tqNeedsN');
  if (!block || !list) return 0;
  const data = alertsData();
  const alerts = data && Array.isArray(data.alerts) ? data.alerts : [];
  const high = alerts.filter(function (alert) { return alert.severity === 'high'; });
  const medium = alerts.filter(function (alert) { return alert.severity === 'medium'; });
  const low = alerts.filter(function (alert) { return alert.severity === 'low'; });
  const actionable = high.length + medium.length;
  const rows = [];
  if (actionable > 0) {
    rows.push('<li class="tq-li">' +
      '<details class="alert-fold" id="alertFold" open>' +
        '<summary><span class="al-sev ' + (high.length ? 'high' : 'medium') + '">需要你：' + actionable + ' 条</span>' +
        '<span class="tq-want">高 ' + high.length + ' · 中 ' + medium.length + ' · 展开/收起告警卡</span></summary>' +
        '<ul class="alert-cards">' + high.concat(medium).map(alertCardHtml).join('') + '</ul>' +
      '</details></li>');
  } else {
    rows.push('<li class="tq-li"><span class="tq-ok">当前没有需要你处理的异常</span>' +
      '<span class="tq-want">告警分类器已跑（高 0 · 中 0）</span></li>');
  }
  if (low.length > 0) {
    rows.push('<li class="tq-li">' +
      '<details class="alert-fold" id="alertFoldLow">' +
        '<summary><span class="al-sev low">另有 ' + low.length + ' 条低优先级提示</span>' +
        '<span class="tq-want">不占「需要你」计数 · 展开查看</span></summary>' +
        '<ul class="alert-cards">' + low.map(alertCardHtml).join('') + '</ul>' +
      '</details></li>');
  }
  const claimable = officialClaimable();
  if (claimable.length > 0) {
    rows.push('<li class="tq-li"><span class="tq-who">在等 <b>负责人（官方任务可认领）</b></span>' +
      '<span class="tq-want">要 认领 ' + claimable.length + ' 条：' + esc(claimable.slice(0, 2).map(function (task) {
        return task.subject || task.id;
      }).join('、')) + (claimable.length > 2 ? '…' : '') + '</span></li>');
  }
  alertsCoverageReasons().slice(0, 2).forEach(function (reason) {
    rows.push('<li class="tq-li"><span class="tq-warn">告警覆盖不完整：' + esc(reason) + '</span></li>');
  });
  list.innerHTML = rows.join('');
  block.hidden = false;
  if (count) count.textContent = String(actionable);
  return actionable > 0 ? actionable : 1;
}
/** 从任务卡标记/告警卡跳到告警：切页、展开对应折叠、滚动并闪烁。 */
function jumpToAlert(alertKey) {
  setPage('butler');
  const card = document.getElementById('alert-card-' + String(alertKey || '').replace(/^alert-card-/, '').replace(/[^A-Za-z0-9_-]/g, '-'));
  if (!card) {
    toast('这条告警已不在当前列表里（页面每 30 秒刷新一次告警）');
    return;
  }
  const fold = card.closest ? card.closest('details') : null;
  if (fold) fold.open = true;
  setTimeout(function () {
    try { card.scrollIntoView({ block: 'center' }); } catch (error) { /* 旧内核无 options */ }
    card.classList.add('al-flash');
    try { card.focus(); } catch (error) { /* 个别内核只读 */ }
    setTimeout(function () { card.classList.remove('al-flash'); }, 2600);
  }, 30);
}

/** 第一问：现在有没有事需要人出手（只认真实板数据）。 */
function tqNeeds() {    const rows = [];
  const board = state.board;
  const tasks = board.kind === 'real' && board.data && Array.isArray(board.data.tasks) ? board.data.tasks : [];
  tasks.forEach(function (task) {
    const name = '「' + (task.title || task.id || '未命名任务') + '」';
    if (task.state === 'awaiting') rows.push({ wait: task.owner || '派发对象', want: '回执确认（超时可能要重派）：' + name });
    else if (task.state === 'undelivered') rows.push({ wait: '派发对象', want: '重新派发：' + name });
    else if (task.state === 'stale') rows.push({ wait: task.owner || '原负责人', want: '接管或重派（租约已过期）：' + name });
  });
  const official = board.kind === 'real' && board.data ? board.data.official : null;
  if (official && official.available === true && Array.isArray(official.tasks)) {
    official.tasks.forEach(function (task) {
      if (task.status === 'pending' && task.ready === true && !task.ownerName && !task.ownerId) {
        rows.push({ wait: '负责人（任务可认领）', want: '认领后开工：「' + (task.subject || task.id) + '」' });
      }
    });
  }
  return rows;
}

/** 第二问：系统是否健康。健康不占位；每行写清等谁、要什么。 */
function tqHealth() {
  const rows = [];
  if (state.cluster.kind === 'mock') {
    rows.push({ wait: 'interconnect 链路', want: '本实例恢复链路（' + shortReason(state.cluster.reason) + '）' });
  }
  if (state.cluster.kind === 'real') {
    const peers = state.cluster.data && Array.isArray(state.cluster.data.peers) ? state.cluster.data.peers : [];
    peers.forEach(function (peer) {
      if (peer.link !== 'up') rows.push({ wait: peer.instanceId || '对端实例', want: '链路恢复（当前 down）' });
    });
  }
  if (state.board.kind === 'unconfigured') {
    rows.push({ wait: 'profile 配置', want: '给 dsh-html-panel 配 config.board.endpoint / token' });
  }
  if (state.board.kind === 'mock') {
    rows.push({ wait: '共享板', want: '恢复可达（' + shortReason(state.board.reason) + '）' });
  }
  if (state.board.kind === 'real' && state.board.data) {
    const health = state.board.data.health;
    if (health && health.ok !== true) rows.push({ wait: '共享板', want: '健康检查通过（/health 未 ok）' });
    if (state.board.data.error) {
      rows.push({ wait: '共享板', want: '正常返回（' + String(state.board.data.error.code || 'error') + '）' });
    }
    const official = state.board.data.official;
    if (official && official.available === false) {
      rows.push({ wait: '官方 Agent Teams 投影', want: '恢复可读（' + String(official.reason || '原因未给出') + '）' });
    } else if (official === undefined || official === null) {
      rows.push({ wait: '新版 Host', want: '重启 DSH 后 /api/board 才有 official 段' });
    }
  }
  if (state.host.kind === 'mock') {
    rows.push({ wait: '本机信息', want: '恢复可读（' + shortReason(state.host.reason) + '）' });
  }
  if (state.tiers.kind === 'missing' || state.tiers.kind === 'mock') {
    const reason = state.tiers.reason || '不可用';
    rows.push({
      wait: 'api/tiers',
      want: /404/.test(reason) ? '重启 DSH 后路由生效（当前 HTTP 404）' : '恢复可读（' + shortReason(reason) + '）'
    });
  }
  if (state.alerts.kind === 'missing') {
    const reason = state.alerts.reason || '不可用';
    rows.push({
      wait: 'api/alerts（TRAIL 告警）',
      want: /404/.test(reason) ? '重启 DSH 后路由生效（当前 HTTP 404）' : '恢复可读（' + shortReason(reason) + '）'
    });
  } else if (state.alerts.kind === 'real') {
    alertsCoverageReasons().slice(0, 2).forEach(function (reason) {
      rows.push({ wait: '告警分类器', want: '恢复完整覆盖（' + shortReason(reason) + '）' });
    });
  }
  return rows;
}

/** 第三问：当前关注的那件事的历史（优先右栏选中节点，其次共享板最近一条任务）。 */
function tqHistory() {
  if (state.tiers.kind === 'real' && state.tierSelectedId) {
    const view = buildTierView();
    const stack = view.tree ? [view.tree] : [];
    let found = null;
    while (stack.length && !found) {
      const node = stack.shift();
      if (!node) continue;
      if (node.id === state.tierSelectedId) { found = node; break; }
      if (node.children && node.children.length) stack.push.apply(stack, node.children);
    }
    if (found) {
      const rows = [{
        wait: (found.name || found.id) + '（T' + found.tier + '）',
        want: (TIER_STATUS[found.status] || '空闲') + ' · 开始 ' + (found.start || '未知')
      }];
      if (found.mode) rows.push({ wait: '子代理模式', want: SUBAGENT_MODE[found.mode] || '未知' });
      if (found.children && found.children.length) {
        rows.push({ wait: found.children.length + ' 个子代理', want: '展开右栏对应节点查看分别是谁' });
      }
      return rows;
    }
  }
  const board = state.board;
  if (board.kind === 'real' && board.data) {
    const tasks = Array.isArray(board.data.tasks) ? board.data.tasks : [];
    const events = Array.isArray(board.data.events) ? board.data.events : [];
    if (tasks.length) {
      const task = tasks[0];
      const related = events.filter(function (event) { return event.task === task.id; });
      return [
        { wait: '最近任务 ' + (task.id || ''), want: '「' + (task.title || '未命名') + '」· ' + taskStateInfo(task).text + ' · 更新 ' + relTime(task.updatedAt) },
        { wait: '证据与事件', want: (Number.isFinite(task.evidenceCount) ? task.evidenceCount + ' 条证据' : '证据数未取到') + ' · 最近事件 ' + related.length + ' 条（任务页 → 事件流看全部）' }
      ];
    }
  }
  return [];
}
