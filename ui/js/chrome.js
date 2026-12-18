/* =====================================================================
 * 渲染：顶栏 / 左栏底部 / 设置页数据源
 * ===================================================================== */
function clusterSummary() {
  const cluster = state.cluster;
  if (cluster.kind === 'real') {
    const peers = Array.isArray(cluster.data.peers) ? cluster.data.peers : [];
    const up = peers.filter(function (peer) { return peer.link === 'up'; }).length;
    return {
      self: (cluster.data.self && cluster.data.self.instanceId) || 'unknown',
      peers: peers,
      up: up,
      text: peers.length + ' 台设备 · ' + up + ' 条链路 up',
      detail: '实例 ' + ((cluster.data.self && cluster.data.self.instanceId) || 'unknown') + ' · 对端 ' + peers.length + ' 个，up ' + up
    };
  }
  if (cluster.kind === 'mock') {
    return { self: null, peers: [], up: 0, text: '链路数据不可用', detail: 'mock 兜底 · ' + cluster.reason };
  }
  return { self: null, peers: [], up: 0, text: '链路载入中…', detail: '载入中…' };
}
function boardSummary() {
  const board = state.board;
  if (board.kind === 'real') {
    const tasks = Array.isArray(board.data.tasks) ? board.data.tasks : [];
    const health = board.data.health;
    const official = board.data.official;
    const officialCount = official && official.available === true && Array.isArray(official.tasks) ? official.tasks.length : null;
    const officialText = official === undefined || official === null
      ? '官方任务板：接口未返回 official 段（需重启 DSH）'
      : official.available === true
        ? '官方任务板 ' + officialCount + ' 任务'
        : '官方任务板不可用';
    return {
      count: tasks.length,
      text: '板上 ' + tasks.length + ' 任务' + (officialCount ? ' · 官方 ' + officialCount : ''),
      pill: health && health.ok ? '板 在线 · ' + health.latencyMs + 'ms' : '板 在线',
      badge: '真实 · 共享板',
      badgeKind: 'real',
      detail: '在线 · ' + (((board.data.source || {}).origin) || 'origin 未给出') + ' · ' + tasks.length + ' 任务 · ' + officialText
    };
  }
  if (board.kind === 'unconfigured') {
    return { count: 0, text: '板未配置', pill: '板 未配置', badge: '板未配置', badgeKind: 'mock', detail: '未配置（profile 里 config.board.endpoint 为空）' };
  }
  if (board.kind === 'mock') {
    return { count: null, text: '板不可达', pill: '板 不可达', badge: 'mock 兜底 · 板不可达', badgeKind: 'mock', detail: 'mock 兜底 · 不可达：' + board.reason };
  }
  return { count: null, text: '板载入中…', pill: '板载入中…', badge: '载入中…', badgeKind: 'loading', detail: '载入中…' };
}
function hostSummary() {
  const host = state.host;
  if (host.kind === 'real') {
    const memory = host.data.memory || {};
    const cpu = host.data.cpu || {};
    const os = host.data.os || {};
    const usedPct = pct(memory.ratio);
    return {
      pill: usedPct !== null ? '内存 ' + usedPct + '%' : '内存 —',
      detail: (host.data.hostname || '—') + ' · ' + (os.platform || '—') + ' · CPU ' +
        (Number.isFinite(cpu.count) ? cpu.count + ' 核' : '—') + ' · 开机 ' +
        (Number.isFinite(os.uptimeSec) ? Math.round(os.uptimeSec / 3600) + ' 小时' : '—')
    };
  }
  if (host.kind === 'mock') return { pill: '本机不可用', detail: 'mock 兜底 · ' + host.reason };
  return { pill: '本机载入中…', detail: '载入中…' };
}
function tiersSummary() {
  const tiers = state.tiers;
  if (tiers.kind === 'real') {
    const source = tiers.data.source || {};
    const remote = Array.isArray(source.remote) ? source.remote : [];
    const up = remote.filter(function (row) { return row.link === 'up'; }).length;
    const note = source.cached === true ? ' · 缓存 ' + Math.round((source.ageMs || 0) / 1000) + 's' : '';
    const modeSource = source.subagentMode === 'official-projection'
      ? ' · 契约：官方投影'
      : source.subagentMode === 'official-projection(no-mode)'
        ? ' · 契约：官方投影（无 mode 数据）'
        : ' · mode：未知（官方投影不可用）';
    return '本机 ' + (source.local || '—') + ' + 远端 interconnect.list（up ' + up + '/' + remote.length + '）' + modeSource + note;
  }
  if (tiers.kind === 'loading') return '载入中…';
  const reason = tiers.reason || '不可用';
  return /404/.test(reason) ? 'api/tiers 路由尚未加载（HTTP 404）：新版 Host 需重启 DSH' : '降级 · ' + reason;
}
/** 0.6.0：告警数据源的一句话摘要（设置页用）。 */
function alertsSummary() {
  const alerts = state.alerts;
  if (alerts.kind === 'real') {
    const data = alerts.data || {};
    const source = data.source || {};
    const counts = data.counts || {};
    const degraded = Array.isArray(data.degraded && data.degraded.reasons) ? data.degraded.reasons.length : 0;
    return 'TRAIL 规则 ' + (source.rules || '—') + ' 条 · 类目 ' + (source.taxonomy || '—') + ' · 高 ' +
      (Number.isFinite(counts.high) ? counts.high : '—') + ' / 中 ' + (Number.isFinite(counts.medium) ? counts.medium : '—') +
      ' / 低 ' + (Number.isFinite(counts.low) ? counts.low : '—') +
      '（板 ' + (source.board || '—') + ' · 层级 ' + (source.tiers || '—') + (degraded ? ' · 覆盖不完整 ' + degraded + ' 项' : '') + '）';
  }
  if (alerts.kind === 'loading') return '载入中…';
  const reason = alerts.reason || '不可用';
  return /404/.test(reason)
    ? 'api/alerts 路由尚未加载（HTTP 404）：新版 Host 需重启 DSH（页面已退回按板状态列「是否需要我」）'
    : '不可用 · ' + reason;
}
function renderChrome() {
  const cluster = clusterSummary();
  const board = boardSummary();
  const host = hostSummary();

  const statDevices = $('#statDevices');
  if (statDevices) statDevices.textContent = cluster.text;
  const statBoard = $('#statBoard');
  if (statBoard) statBoard.textContent = board.text;

  const online = state.host.kind === 'real' || state.cluster.kind === 'real';
  const connectionText = online ? '本机在线' : (state.host.kind === 'loading' ? '连接中' : '连接受限');
  $('#statSelf').textContent = $('#sfText').textContent = connectionText;
  $('#statSelf').previousElementSibling.className = 'dot ' + (online ? 'run' : 'queue');
  const sfDev = $('#sfDev');
  if (sfDev) sfDev.textContent = cluster.self || '—';
  const sfSub = $('#sfSub');
  if (sfSub) {
    sfSub.textContent = cluster.text;
    sfSub.title = state.cluster.kind === 'mock' ? 'mock 兜底 · ' + state.cluster.reason : '';
  }
  const sfDot = $('#sfDot');
  if (sfDot) sfDot.className = 'dot ' + (state.cluster.kind === 'real' ? 'run' : (state.cluster.kind === 'mock' ? 'queue' : 'idle'));

  const navTasks = $('#navTasksCount');
  if (navTasks) {
    if (state.board.kind === 'real') { navTasks.hidden = false; navTasks.textContent = String(board.count); }
    else navTasks.hidden = true;
  }
  const navCluster = $('#navClusterCount');
  if (navCluster) {
    if (state.cluster.kind === 'real') { navCluster.hidden = false; navCluster.textContent = cluster.up + '/' + cluster.peers.length; }
    else navCluster.hidden = true;
  }

  const pillBoard = $('#pillBoard');
  if (pillBoard) pillBoard.textContent = board.pill;
  const pillHost = $('#pillHost');
  if (pillHost) pillHost.textContent = host.pill;

  const setVersion = $('#setVersion');
  if (setVersion) setVersion.textContent = '1.3.0';
  const setButler = $('#setButler');
  if (setButler) {
    const butler = state.butler;
    if (butler.kind === 'real') {
      const data = butler.data;
      const source = data.source || {};
      const binding = data.binding || {};
      const remote = Array.isArray(data.remote) ? data.remote : [];
      const up = remote.filter(function (row) { return row.link === 'up'; }).length;
      setButler.textContent = (binding.available === true
        ? '绑定 ' + (binding.resolvedBy === 'config' ? '配置固定' : '最近根会话') + ' · ' + (binding.title || binding.sessionId)
        : '未绑定（' + String(binding.reason || '原因未给出').slice(0, 60) + '）') +
        ' · 本机会话 ' + (Number.isFinite(data.total) ? data.total : 0) +
        ' · 远端 ' + up + '/' + remote.length + ' 只读' +
        ' · 对话 ' + (state.dialog.kind === 'real' ? '只读可读' : (state.dialog.kind === 'missing' ? '路由未加载' : '不可用'));
    } else if (butler.kind === 'loading') {
      setButler.textContent = '载入中…';
    } else {
      setButler.textContent = /404/.test(butler.reason || '')
        ? 'api/butler/sessions 路由尚未加载（HTTP 404）：0.8.0 Host 需重启 DSH 后生效（中栏不显示示例对话）'
        : '不可用 · ' + (butler.reason || '原因未给出');
    }
  }
  // 0.8.0：专属会话与写通道的现场状态（写通道的 token 不显示，只显示开关/原因）。
  const setPinned = $('#setPinned');
  if (setPinned) {
    const binding = bindingOf();
    const data = state.butler.kind === 'real' ? state.butler.data : null;
    const writeInfo = data && data.write && typeof data.write === 'object' ? data.write : null;
    if (binding && binding.resolvedBy === 'config') {
      setPinned.textContent = String(butlerLabelOf(binding)) + ' · ' + (binding.available === true
        ? '已绑定会话 ' + String(binding.sessionId || '').slice(0, 18) + '…（' + (binding.title || '标题未给出') + '）'
        : '会话不存在：' + String(binding.reason || '原因未给出'));
    } else if (state.butler.kind === 'real') {
      setPinned.textContent = '未配置（config.butler.sessionId 为空，当前自动绑定最近根会话）';
    } else if (state.butler.kind === 'missing') {
      setPinned.textContent = '需重启 DSH 后由 M0 读取 config.butler.sessionId';
    } else {
      setPinned.textContent = '载入中…';
    }
    if (writeInfo && typeof writeInfo.targetSessionId === 'string') setPinned.title = '写通道目标：' + writeInfo.targetSessionId;
  }
  const setWrite = $('#setWrite');
  if (setWrite) {
    const write = writeChannelState();
    setWrite.textContent = write.available === true
      ? '已开启：只发 ' + String(write.sessionId || '').slice(0, 18) + '…；每次发送二次确认；限流 10 条/分钟'
      : '不可用：' + write.reason;
  }
  const setBoard = $('#setBoard');
  if (setBoard) setBoard.textContent = board.detail;
  const setOfficial = $('#setOfficial');
  if (setOfficial) {
    const official = state.board.kind === 'real' && state.board.data ? state.board.data.official : null;
    if (official && official.available === true) {
      const teams = Array.isArray(official.teams) ? official.teams : [];
      const enabled = teams.filter(function (team) { return team.enabled === true; }).length;
      setOfficial.textContent = '可用 · ' + (Array.isArray(official.tasks) ? official.tasks.length : 0) +
        ' 任务 · ' + enabled + ' 个团队（只读 agentTeam 投影）' + (official.truncated === true ? ' · 已截断' : '');
    } else if (official && official.available === false) {
      setOfficial.textContent = '不可用 · ' + String(official.reason || '原因未给出');
    } else {
      setOfficial.textContent = '接口未返回 official 段（新版 Host 需重启 DSH 后生效）';
    }
  }
  const setCluster = $('#setCluster');
  if (setCluster) setCluster.textContent = state.cluster.kind === 'real'
    ? 'interconnect 正常 · ' + cluster.detail
    : cluster.detail;
  const setHost = $('#setHost');
  if (setHost) setHost.textContent = host.detail;
  const setTiersSource = $('#setTiersSource');
  if (setTiersSource) setTiersSource.textContent = tiersSummary();
  const setAlerts = $('#setAlerts');
  if (setAlerts) setAlerts.textContent = alertsSummary();

  const boardBadge = $('#boardBadge');
  const boardBadgeText = $('#boardBadgeText');
  if (boardBadge && boardBadgeText) {
    boardBadge.setAttribute('data-kind', board.badgeKind);
    boardBadgeText.textContent = board.badge + (state.board.kind === 'mock' ? '（' + state.board.reason.slice(0, 40) + '）' : '');
  }
  const recentHint = $('#recentHint');
  if (recentHint) {
    recentHint.textContent = state.board.kind === 'real'
      ? '共享板 ' + (((state.board.data.source || {}).origin) || '') + ' · 只读 · 30 秒刷新'
      : board.detail;
    recentHint.title = recentHint.textContent;
  }
  const clusterHint = $('#clusterHint');
  if (clusterHint) clusterHint.textContent = state.cluster.kind === 'real' ? '数据：api/cluster · 只读' : cluster.detail;
  renderThreeQuestions();
  markState();
}
