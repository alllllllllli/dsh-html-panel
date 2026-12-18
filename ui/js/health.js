/* =====================================================================
 * 0.8.0：一行细状态条（替代 0.5.0 三问条的主位）
 *
 * - 细条只占 36–44px：一行摘要 + 右侧展开箭头；健康/降级用一枚小 chip 提示。
 * - 有 high 告警时默认展开（同一批 high 不反复抢回；新 high 再展开），medium 只提示。
 * - 展开后才渲染原来的「是否需要我 / 系统是否健康 / 这件事的历史」，默认收起。
 * - 数据仍只来自已加载的真实接口（告警 / 板 / 层级 / 会话清单），不编数字。
 * ===================================================================== */

/** 状态条计数：告警高/中/低、健康问题数、在管活会话数、板任务数。 */
function statusCounts() {
  const alerts = alertsData();
  let high = 0
  let medium = 0
  let low = 0
  if (alerts) {
    const list = Array.isArray(alerts.alerts) ? alerts.alerts : []
    high = list.filter(function (alert) { return alert.severity === 'high' }).length
    medium = list.filter(function (alert) { return alert.severity === 'medium' }).length
    low = list.filter(function (alert) { return alert.severity === 'low' }).length
  } else {
    // 告警路由没加载时按 0.5.0 口径退回板状态；只当中等提示，不冒充告警。
    medium = tqNeeds().length
  }
  const health = tqHealth().length
  const butler = state.butler.kind === 'real' && state.butler.data ? state.butler.data : null
  const nodes = butler && Array.isArray(butler.nodes) ? butler.nodes : []
  const active = nodes.filter(function (node) { return node && node.active === true && node.readonly !== true }).length
  const tasks = state.board.kind === 'real' && state.board.data && Array.isArray(state.board.data.tasks)
    ? state.board.data.tasks.length
    : null
  return { high: high, medium: medium, low: low, health: health, active: active, tasks: tasks }
}

/** 一行摘要文案：需要你 N 条 · 高 H 中 M / 一切正常 · 在管 X 个活 · 板 Y 任务。 */
function statusSummaryText(counts) {
  const needs = counts.high + counts.medium
  if (needs > 0) {
    return '需要你 ' + needs + ' 条 · 高 ' + counts.high + ' 中 ' + counts.medium +
      (counts.active > 0 ? ' · 在管 ' + counts.active + ' 个活' : '')
  }
  const parts = [counts.health > 0 ? '有 ' + counts.health + ' 项降级' : '一切正常']
  if (counts.active > 0) parts.push('在管 ' + counts.active + ' 个活')
  if (Number.isFinite(counts.tasks)) parts.push('板 ' + counts.tasks + ' 任务')
  return parts.join(' · ')
}

/** 展开 / 收起细状态条（永久常驻：展开态写进 storage，重开恢复）。 */
function setStatusBarExpanded(open) {
  state.statusBar.expanded = open === true
  const detail = $('#statusDetail')
  if (detail) detail.hidden = !state.statusBar.expanded
  const bar = $('#statusBar')
  if (bar) bar.setAttribute('data-expanded', state.statusBar.expanded ? 'true' : 'false')
  const toggle = $('#statusToggle')
  if (toggle) toggle.setAttribute('aria-expanded', state.statusBar.expanded ? 'true' : 'false')
  setDatasetFlag('statusbar', state.statusBar.expanded ? 'expanded' : 'collapsed')
  restoreWrite(RESTORE_KEYS.statusBar, state.statusBar.expanded ? '1' : '0')
}

/** 渲染细状态条：摘要 + dot + chips；有 high 时默认展开。 */
function renderStatusBar() {
  const bar = $('#statusBar')
  if (!bar) return
  const counts = statusCounts()
  const summary = $('#statusSummary')
  if (summary) summary.textContent = statusSummaryText(counts)
  const dot = $('#statusDot')
  if (dot) {
    dot.className = 'dot ' + (counts.high > 0 ? 'blocked' : (counts.medium > 0 || counts.health > 0 ? 'queue' : 'run'))
  }
  const chips = $('#statusChips')
  if (chips) {
    const parts = []
    if (counts.health > 0) {
      if (counts.high + counts.medium > 0) parts.push('<span class="sb-chip warn">' + counts.health + ' 项降级</span>')
    }
    else if (state.alerts.kind === 'real' || state.tiers.kind === 'real') parts.push('<span class="sb-chip ok">健康</span>')
    else parts.push('<span class="sb-chip">数据未就绪</span>')
    if (counts.high + counts.medium > 0) {
      parts.push('<span class="sb-chip ' + (counts.high > 0 ? 'bad' : 'warn') + '">高 ' + counts.high + ' · 中 ' + counts.medium + '</span>')
    }
    if (writeChannelState().available === true) parts.push('<span class="sb-chip write">写通道已开</span>')
    chips.innerHTML = parts.join('')
  }
  // 有 high 告警时默认展开；同一批 high 不重复抢回展开（用户手动收起后保持），新 high 再展开。
  if (counts.high > 0) {
    const sig = 'h' + counts.high + ':' + counts.medium
    if (state.statusBar.lastHighSig !== sig) {
      state.statusBar.lastHighSig = sig
      setStatusBarExpanded(true)
    }
  } else if (state.statusBar.lastHighSig !== '') {
    state.statusBar.lastHighSig = ''
  }
  bar.setAttribute('data-expanded', state.statusBar.expanded ? 'true' : 'false')
  setDatasetFlag('statusbar', state.statusBar.expanded ? 'expanded' : 'collapsed')
}

/** 渲染三问内容（展开面板里的三块）；细状态条计数同一次刷新。 */
function renderThreeQuestions() {
  // 0.6.0：告警路由可用时，第一问由 TRAIL 告警驱动；路由未加载（Host 未重启）时
  // 退回 0.5.0 的「按板状态直接列」路径，行为不变、不额外占行。
  if (alertsData() !== null) renderNeedsAlerts()
  else tqFill('tqNeeds', 'tqNeedsN', 'tqNeedsList', tqNeeds())
  tqFill('tqHealth', 'tqHealthN', 'tqHealthList', tqHealth())
  tqFill('tqHistory', 'tqHistoryN', 'tqHistoryList', tqHistory())
  renderStatusBar()
}
