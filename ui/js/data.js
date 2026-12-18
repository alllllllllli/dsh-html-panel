/* =====================================================================
 * 数据加载：四条同源只读路由 + 状态机
 * 失败处理有两条不同路径，别混：
 *   - 首次加载失败（此前没有好数据）→ 该模块回落 MOCK，并标「mock 兜底 · 原因」；
 *   - 轮询失败（此前有真实数据）→ 保留上一次好数据，只在横幅标
 *     「数据过期 · HH:MM:SS / 原因」，**不闪回 mock**。
 * ===================================================================== */
function noteSuccess(kind) {
  if (state.staleReasons[kind]) {
    delete state.staleReasons[kind];
    renderStale();
  }
}
function noteFailure(kind, reason) {
  state.staleReasons[kind] = reason;
  state.staleAt = Date.now();
  renderStale();
}
/** 数据过期横幅：只在轮询失败且手里还有上一次好数据时出现。 */
function renderStale() {
  const chip = $('#chipStale');
  if (!chip) return;
  const kinds = Object.keys(state.staleReasons);
  if (!kinds.length) {
    chip.hidden = true;
    return;
  }
  const reason = kinds.map(function (kind) { return MODULE_LABEL[kind] + '：' + state.staleReasons[kind]; }).join('；');
  const text = $('#chipStaleText');
  if (text) text.textContent = '数据过期 · ' + fmtMs(state.staleAt) + ' / ' + reason.slice(0, 130);
  chip.hidden = false;
}

/* ---------------- 集群：api/cluster ---------------- */
function isClusterPayload(data) {
  return !!data && typeof data === 'object' &&
    typeof data.interconnect === 'boolean' &&
    !!data.self && typeof data.self.instanceId === 'string' &&
    Array.isArray(data.peers) &&
    data.peers.every(function (p) { return !!p && typeof p === 'object' && typeof p.instanceId === 'string'; });
}
async function loadCluster() {
  try {
    const data = await fetchJson('api/cluster', 5000);
    if (!isClusterPayload(data)) throw new Error('结构不符');
    if (data.interconnect !== true || data.error) {
      throw new Error(data.error || '本实例没有 interconnect 服务');
    }
    state.cluster = { kind: 'real', data: data, reason: '' };
    noteSuccess('cluster');
    renderClusterModule();
  } catch (error) {
    const reason = shortReason(error);
    if (state.cluster.kind === 'real') {
      noteFailure('cluster', reason);
      return;
    }
    state.cluster = { kind: 'mock', data: null, reason: reason };
    renderClusterModule();
  }
  renderChrome();
}

/* ---------------- 共享板：api/board ---------------- */
function isBoardPayload(data) {
  return !!data && typeof data === 'object' &&
    typeof data.configured === 'boolean' &&
    (data.configured !== true || (
      !!data.source && typeof data.source.origin === 'string' &&
      Array.isArray(data.tasks) &&
      Array.isArray(data.events)
    ));
}
async function loadBoard() {
  try {
    const data = await fetchJson('api/board', 8000);
    if (!isBoardPayload(data)) throw new Error('结构不符');
    if (data.configured !== true) {
      state.board = { kind: 'unconfigured', data: data, reason: '' };
      noteSuccess('board');
    } else if (data.error) {
      const reason = String(data.error.code || 'board-error') + ' · ' + String(data.error.message || '未知错误');
      if (state.board.kind === 'real') {
        noteFailure('board', reason);
        return;
      }
      state.board = { kind: 'mock', data: null, reason: reason };
    } else {
      state.board = { kind: 'real', data: data, reason: '' };
      noteSuccess('board');
    }
  } catch (error) {
    const reason = shortReason(error);
    if (state.board.kind === 'real') {
      noteFailure('board', reason);
      return;
    }
    state.board = { kind: 'mock', data: null, reason: reason };
  }
  renderBoardModule();
  renderChrome();
}

/* ---------------- 本机：api/host ---------------- */
function isHostPayload(data) {
  return !!data && typeof data === 'object' &&
    Array.isArray(data.disks) &&
    !!data.memory && typeof data.memory === 'object';
}
async function loadHost() {
  try {
    const data = await fetchJson('api/host', 5000);
    if (!isHostPayload(data)) throw new Error('结构不符');
    state.host = { kind: 'real', data: data, reason: '' };
    noteSuccess('host');
  } catch (error) {
    const reason = shortReason(error);
    if (state.host.kind === 'real') {
      noteFailure('host', reason);
      return;
    }
    state.host = { kind: 'mock', data: null, reason: reason };
  }
  renderHostModule();
  renderChrome();
}

/* ---------------- 派活层级：api/tiers ---------------- */
function isTiersPayload(data) {
  return !!data && typeof data === 'object' &&
    !!data.root && typeof data.root === 'object' && typeof data.root.id === 'string' &&
    Array.isArray(data.nodes);
}
async function loadTiers() {
  try {
    const data = await fetchJson('api/tiers', 4500);
    if (!isTiersPayload(data)) throw new Error('结构不符');
    state.tiers = { kind: 'real', data: data, reason: '' };
    noteSuccess('tiers');
  } catch (error) {
    const reason = shortReason(error);
    if (state.tiers.kind === 'real') {
      noteFailure('tiers', reason);
      return;
    }
    state.tiers = { kind: 'missing', data: null, reason: reason };
  }
  renderTiers();
  renderChrome();
}

/* ---------------- 告警：api/alerts（0.6.0，TRAIL 规则分类器） ---------------- */
function isAlertsPayload(data) {
  return !!data && typeof data === 'object' &&
    typeof data.generatedAt === 'string' &&
    !!data.counts && typeof data.counts === 'object' &&
    typeof data.counts.high === 'number' && typeof data.counts.medium === 'number' && typeof data.counts.low === 'number' &&
    Array.isArray(data.alerts) &&
    data.alerts.every(function (alert) {
      return !!alert && typeof alert === 'object' &&
        typeof alert.id === 'string' && typeof alert.category === 'string' &&
        (alert.severity === 'high' || alert.severity === 'medium' || alert.severity === 'low') &&
        typeof alert.why === 'string' && Array.isArray(alert.evidence) &&
        typeof alert.suggestion === 'string';
    });
}
async function loadAlerts() {
  try {
    const data = await fetchJson('api/alerts', 5000);
    if (!isAlertsPayload(data)) throw new Error('结构不符');
    state.alerts = { kind: 'real', data: data, reason: '' };
    noteSuccess('alerts');
  } catch (error) {
    const reason = shortReason(error);
    if (state.alerts.kind === 'real') {
      noteFailure('alerts', reason);
      return;
    }
    state.alerts = { kind: 'missing', data: null, reason: reason };
  }
  // 告警会改「三问第一问」和任务卡标记，两个都要重渲染。
  renderThreeQuestions();
  renderTasks();
  renderChrome();
  markState();
}

/* ---------------- 永续常驻：continuity / context / digest（新路由，404 时降级「未知」） ---------------- */
async function loadContinuity() {
  try {
    const data = await fetchJson('api/butler/continuity', 5000);
    if (!data || typeof data !== 'object') throw new Error('结构不符');
    state.continuity = { kind: 'real', data: data, reason: '' };
  } catch (error) {
    state.continuity = { kind: 'missing', data: null, reason: shortReason(error) };
  }
  renderContinuity();
}
/** 绑定条上的「常驻 X 小时 · 重建 N 次」；路由 404 / unavailable → 「未知」并写明原因（不刷屏报错）。 */
function renderContinuity() {
  const view = RESTORE_PURE.continuityView(state.continuity.kind === 'real' ? state.continuity.data : null);
  const uptime = $('#contUptime');
  const rebuild = $('#contRebuild');
  const detail = state.continuity.kind === 'real'
    ? view.title
    : view.title + '：' + shortReason(state.continuity.reason || '原因未给出');
  if (uptime) {
    uptime.textContent = view.uptimeText;
    uptime.title = detail;
    uptime.hidden = false;
  }
  if (rebuild) {
    rebuild.textContent = view.rebuildText;
    rebuild.title = detail;
    rebuild.hidden = false;
  }
  setDatasetFlag('continuity', state.continuity.kind);
}

async function loadContext() {
  try {
    const data = await fetchJson('api/butler/context', 5000);
    if (!data || typeof data !== 'object') throw new Error('结构不符');
    state.context = { kind: 'real', data: data, reason: '' };
  } catch (error) {
    state.context = { kind: 'missing', data: null, reason: shortReason(error) };
  }
  renderContext();
}
/** composer 底部「上下文」pill：used/limit 百分比；>80% 警示，100% / 不可用 → 「未知」。 */
function renderContext() {
  const wrap = $('#pillContextWrap');
  const pill = $('#pillContext');
  const view = RESTORE_PURE.contextPillView(state.context.kind === 'real' ? state.context.data : null);
  if (pill) pill.textContent = view.text;
  if (wrap) {
    wrap.setAttribute('data-tone', view.tone || '');
    wrap.title = state.context.kind === 'real'
      ? view.title
      : view.title + '：' + shortReason(state.context.reason || '原因未给出');
  }
  setDatasetFlag('context', view.ok ? 'ok' : 'unknown');
}

function digestAtText(at) {
  if (typeof at === 'string' && at !== '') {
    return fmtClock(at) || at.slice(0, 16);
  }
  if (Number.isFinite(at)) return fmtMs(at) || '—';
  return '—';
}
async function loadDigest() {
  const body = $('#digestBody');
  if (body) body.textContent = '正在读取今日归档…';
  try {
    const data = await fetchJson('api/butler/digest?days=1', 7000);
    if (!data || typeof data !== 'object') throw new Error('结构不符');
    state.digest = { kind: 'real', data: data, reason: '' };
  } catch (error) {
    state.digest = { kind: 'missing', data: null, reason: shortReason(error) };
  }
  renderDigest();
}
/** 今日归档只读浮层：counts + 前几条 items；没数据就明说「暂无归档」（不编内容）。 */
function renderDigest() {
  const body = $('#digestBody');
  const meta = $('#digestMeta');
  if (!body) return;
  body.innerHTML = '';
  const digest = state.digest;
  if (digest.kind !== 'real') {
    const reason = digest.reason || '原因未给出';
    if (meta) meta.textContent = 'api/butler/digest · 不可用';
    const empty = document.createElement('p');
    empty.className = 'digest-empty';
    empty.textContent = /404/.test(reason)
      ? '暂无归档：api/butler/digest 路由尚未加载（HTTP 404）—— 面板其余功能不受影响，Host 半生效后再看。'
      : '暂无归档：' + reason;
    body.appendChild(empty);
    return;
  }
  const view = RESTORE_PURE.digestView(digest.data);
  if (view.ok !== true) {
    // 路由在、宿主如实降级（HTTP 200 + ok:false + reason）：写原因，不编「0 条」。
    if (meta) meta.textContent = 'api/butler/digest · 不可用';
    const empty = document.createElement('p');
    empty.className = 'digest-empty';
    const reason = digest.data && typeof digest.data.reason === 'string' ? digest.data.reason : '';
    empty.textContent = '暂无归档：' + (reason || '宿主未给出原因');
    body.appendChild(empty);
    return;
  }
  if (meta) {
    const parts = [];
    if (view.date) parts.push(view.date);
    if (view.source) parts.push('来源 ' + view.source);
    if (view.coverage === 'partial') parts.push('覆盖不完整');
    meta.textContent = parts.length ? parts.join(' · ') : 'api/butler/digest · 只读';
  }
  const counts = document.createElement('p');
  counts.className = 'digest-counts';
  counts.textContent = view.countsText;
  body.appendChild(counts);
  // 宿主 counts 某项为 null 表示该数据源不可用（显示「—」，不当作 0）；有降级原因就写清楚。
  if (view.degraded.length > 0) {
    const gap = document.createElement('p');
    gap.className = 'digest-empty';
    gap.textContent = '数据缺口：' + view.degraded.join('；');
    body.appendChild(gap);
  }
  if (view.empty) {
    const empty = document.createElement('p');
    empty.className = 'digest-empty';
    empty.textContent = '暂无归档：今天还没有可归档的条目。';
    body.appendChild(empty);
    return;
  }
  const list = document.createElement('ul');
  list.className = 'digest-list';
  view.items.forEach(function (item) {
    const row = document.createElement('li');
    const kind = document.createElement('span');
    kind.className = 'dg-kind';
    kind.textContent = item.kind;
    const text = document.createElement('span');
    text.className = 'dg-text';
    text.textContent = item.text;
    const at = document.createElement('span');
    at.className = 'dg-at';
    at.textContent = digestAtText(item.at);
    row.appendChild(kind);
    row.appendChild(text);
    row.appendChild(at);
    list.appendChild(row);
  });
  body.appendChild(list);
}
function openDigest() {
  const panel = $('#digestPanel');
  if (!panel) return;
  panel.hidden = false;
  loadDigest();
}
function closeDigest() {
  const panel = $('#digestPanel');
  if (panel) panel.hidden = true;
}
