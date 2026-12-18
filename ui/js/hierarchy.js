/* =====================================================================
 * 右栏：派活层级（T0 大管家 → T1 活会话 → T2/T3 子代理）
 * 数据来源：api/tiers（本机活会话 + 子代理血缘 + 远端 interconnect.list）。
 * ===================================================================== */
/**
 * 扁平节点 → 右栏树视图：`api/butler/sessions` 与 `api/tiers` 两种 payload 共用一份转换。
 * 只认 payload 里给的真实字段（status/statusText/updatedAt/readonly/mode），不在这里编状态。
 * @param {object} data 含 root / nodes / degraded / source 的响应体
 * @param {{kind:string, note?:string}} options kind ∈ butler|tiers
 */
function tierViewFromPayload(data, options) {
  const opts = options || {};
  const root = data.root || {};
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const byParent = new Map();
  rawNodes.forEach(function (node) {
    if (!node || typeof node.id !== 'string') return;
    const parent = typeof node.parentId === 'string' ? node.parentId : '';
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(node);
  });
  const counts = { 1: 0, 2: 0, 3: 0 };
  const seen = new Set();
  const attached = new Set();
  let guard = 0;
  function convert(node, fallbackTier) {
    if (!node || typeof node.id !== 'string' || seen.has(node.id) || guard > 400) return null;
    guard += 1;
    seen.add(node.id);
    attached.add(node.id);
    const tier = Number.isInteger(node.tier) && node.tier >= 1 ? node.tier : fallbackTier;
    const status = TIER_STATUS[node.status] ? node.status : 'idle';
    const statusText = typeof node.statusText === 'string' && node.statusText !== ''
      ? node.statusText
      : (TIER_STATUS[status] || '空闲');
    const start = node.startedAt ? fmtStamp(node.startedAt) : '';
    const kids = (byParent.get(node.id) || []).map(function (kid) { return convert(kid, tier + 1); }).filter(Boolean);
    const kind = node.kind === 'subagent' ? '子代理' : '会话';
    // 官方 subagent 契约（dsh-client-ui-subagent）：mode 只对子代理有意义；T1 会话不适用。
    const mode = node.kind === 'subagent' ? (SUBAGENT_MODE[node.mode] ? node.mode : 'unknown') : '';
    const modeText = mode ? (SUBAGENT_MODE[mode] || '未知') : '';
    const readonly = node.readonly === true || node.controllable === false;
    const updatedMs = node.updatedAt ? Date.parse(node.updatedAt) : Number.NaN;
    const updated = Number.isFinite(updatedMs) ? relTime(updatedMs) : '';
    const meta = [];
    if (mode) meta.push('模式 ' + modeText);
    if (kids.length) meta.push(kids.length + ' 个子代理');
    if (updated) meta.push('最后活动 ' + updated);
    if (readonly) meta.push('只读');
    const bits = [kind];
    if (modeText) bits.push(modeText);
    if (readonly) bits.push('跨机只读');
    if (start) bits.push('开始 ' + start);
    return {
      tier: tier,
      id: node.id,
      name: String(node.title || node.id),
      device: String(node.device || '—'),
      status: status,
      statusText: statusText,
      start: start || '—',
      mode: mode,
      readonly: readonly,
      parentSessionId: typeof node.parentSessionId === 'string' ? node.parentSessionId : '',
      childSessionId: typeof node.childSessionId === 'string' ? node.childSessionId : '',
      task: bits.join(' · '),
      meta: meta,
      children: kids,
      emptyNote: '',
      emptySub: ''
    };
  }
  const rootId = typeof root.id === 'string' ? root.id : '本机';
  const children = (byParent.get(rootId) || []).map(function (node) { return convert(node, 1); }).filter(Boolean);
  // 父节点不在树里的节点挂到 T1，宁可多一个节点也不丢。
  rawNodes.forEach(function (node) {
    if (!node || typeof node.id !== 'string' || attached.has(node.id)) return;
    const extra = convert(node, 1);
    if (extra) {
      extra.tier = 1;
      children.push(extra);
    }
  });
  // 计数按最终树 walk 推导（不在 convert 里累加，避免孤儿节点被计两次）。
  const walkCounts = function (node) {
    if (node.tier === 1) counts[1] += 1;
    else if (node.tier === 2) counts[2] += 1;
    else if (node.tier >= 3) counts[3] += 1;
    node.children.forEach(walkCounts);
  };
  children.forEach(walkCounts);
  const tree = {
    tier: 0, id: 'root', name: String(root.label || '大管家'), device: String(root.device || rootId),
    status: 'run', statusText: '运行中', start: root.startedAt ? fmtStamp(root.startedAt) : '—',
    task: '本实例 · T1 会话 ' + counts[1] + ' 个',
    meta: ['T1×' + counts[1], 'T2×' + counts[2], 'T3+×' + counts[3]],
    children: children,
    emptyNote: children.length === 0 ? '暂无可见会话' : '',
    emptySub: children.length === 0 ? '本机与其它设备都没有可见会话（或链路 down，见集群页）' : ''
  };
  let degraded = data.degraded && typeof data.degraded.reason === 'string' ? data.degraded.reason : '';
  if (opts.note) degraded = degraded ? (degraded + '；' + opts.note) : opts.note;
  return {
    kind: opts.kind || 'tiers',
    tree: tree,
    counts: counts,
    degraded: degraded,
    source: data.source || null,
    generatedAt: data.generatedAt
  };
}

/**
 * 右栏视图：优先 M0（真实 state + 只读远端），M0 未加载时退回 api/tiers 的真实层级
 * 并写明「状态降级」，两个都不可用时如实显示原因，绝不编造节点。
 */
function buildTierView() {
  const butler = state.butler;
  if (butler.kind === 'real') {
    return tierViewFromPayload(butler.data, { kind: 'butler' });
  }
  const tiers = state.tiers;
  if (tiers.kind === 'real') {
    const reason = butler.kind === 'missing' ? (butler.reason || '') : '';
    const note = /404/.test(reason)
      ? '右栏状态降级：api/butler/sessions 路由尚未加载（HTTP 404，需重启 DSH）；当前只显示 api/tiers 的层级快照，没有排队/等审批/等回答状态'
      : (reason ? '右栏状态降级：api/butler/sessions 不可用（' + reason + '）；当前只显示 api/tiers 的层级快照' : '');
    return tierViewFromPayload(tiers.data, { kind: 'tiers', note: note });
  }
  if (butler.kind === 'loading' || tiers.kind === 'loading') {
    return {
      kind: 'loading',
      tree: { tier: 0, id: 'root', name: '大管家', device: '—', status: 'idle', statusText: '连接中', start: '—',
        task: '会话数据载入中…', meta: [], children: [], emptyNote: '载入中…', emptySub: '正在读取本机会话状态与子代理血缘' },
      counts: null, degraded: '', source: null
    };
  }
  const reason = butler.reason || tiers.reason || '会话数据不可用';
  const hint = /404/.test(reason)
    ? '未连接到桌面端，暂时无法获取层级（HTTP 404）。'
    : reason;
  return {
    kind: 'missing',
    tree: { tier: 0, id: 'root', name: '大管家', device: '—', status: 'idle', statusText: '未知', start: '—',
      task: '会话数据不可用', meta: [], children: [], emptyNote: '会话数据不可用', emptySub: hint },
    counts: null, degraded: hint, source: null
  };
}

/** 层级节点 → HTML。所有外部文本都过 esc()；动态值只进 data-*，不进可执行位置。 */
function renderNode(n) {
  const level = Math.min(n.tier, 3);
  const kids = n.children && n.children.length ? n.children : null;
  const fold = kids
    ? '<button class="fold" type="button" aria-expanded="true" aria-label="折叠或展开子节点"><svg class="i"><use href="#i-chev"></use></svg></button>'
    : '';
  const meta = n.meta && n.meta.length
    ? '<div class="nmeta">' + n.meta.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>'
    : '';
  const head = '<div class="head" tabindex="0" role="treeitem" aria-level="' + (n.tier + 1) + '"' + (kids ? ' aria-expanded="true"' : '') + '>' +
    '<span class="badge" aria-hidden="true">T' + n.tier + '</span>' +
    '<div class="card">' +
      '<div class="nrow"><i class="dot ' + n.status + '"></i><span class="nname" title="' + esc(n.name) + '">' + esc(n.name) + '</span>' +
        (n.mode ? '<span class="mode-tag">' + esc(SUBAGENT_MODE[n.mode] || '未知') + '</span>' : '') +
        (n.readonly ? '<span class="ro-tag">只读</span>' : '') +
        '<span class="nst ' + n.status + '">' + esc(n.statusText || TIER_STATUS[n.status] || '空闲') + '</span>' + fold + '</div>' +
      '<div class="nsub"><span class="dev"><svg class="i"><use href="#i-monitor"></use></svg>' + esc(n.device) + '</span>' +
        '<span class="ntask">' + esc(n.task) + '</span></div>' +
      meta +
    '</div>' +
  '</div>';
  let kidsHtml = '';
  if (kids) {
    kidsHtml = '<div class="kids" role="group">' + kids.map(renderNode).join('') + '</div>';
  } else if (n.emptyNote) {
    kidsHtml = '<div class="kids"><div class="empty"><span class="empty-t">' + esc(n.emptyNote) + '</span><span>' + esc(n.emptySub || '') + '</span></div></div>';
  }
  return '<div class="node lv' + level + '" role="none" data-id="' + esc(n.id) + '" data-name="' + esc(n.name) + '" data-device="' + esc(n.device) +
    '" data-level="T' + n.tier + '" data-status="' + esc(n.statusText || '') + '" data-task="' + esc(n.task) + '" data-start="' + esc(n.start || '—') +
    '" data-mode="' + esc(n.mode || '') + '" data-readonly="' + (n.readonly ? '1' : '') +
    '" data-child-session="' + esc(n.childSessionId || '') + '" data-parent-session="' + esc(n.parentSessionId || '') + '">' +
    head + kidsHtml + '</div>';
}

function clearTierSelection() {
  const tree = $('#tree');
  if (!tree) return;
  tree.classList.remove('has-sel');
  Array.prototype.forEach.call(tree.querySelectorAll('.node'), function (node) {
    node.classList.remove('sel', 'path', 'sub');
  });
}
function applyTierSelection() {
  clearTierSelection();
  const tree = $('#tree');
  const id = state.tierSelectedId;
  if (!tree || !id) return;
  let node = null;
  Array.prototype.forEach.call(tree.querySelectorAll('.node'), function (candidate) {
    if (node === null && candidate.getAttribute('data-id') === id) node = candidate;
  });
  if (!node) { state.tierSelectedId = ''; return; }
  node.classList.add('sel');
  let parent = node;
  while (parent) {
    parent.classList.add('path');
    parent = parent.parentElement ? parent.parentElement.closest('.node') : null;
  }
  Array.prototype.forEach.call(node.querySelectorAll('.node'), function (kid) { kid.classList.add('sub'); });
  tree.classList.add('has-sel');
}
function renderTiers() {
  const view = buildTierView();
  const tree = $('#tree');
  if (tree) {
    tree.innerHTML = renderNode(view.tree);
    applyTierSelection();
  }
  const counts = view.counts;
  const loading = view.kind === 'loading';
  const cntT0 = $('#cntT0');
  if (cntT0) cntT0.textContent = !counts ? '–' : '1';
  const cntT1 = $('#cntT1');
  if (cntT1) cntT1.textContent = counts ? String(counts[1]) : '–';
  const cntT2 = $('#cntT2');
  if (cntT2) cntT2.textContent = counts ? String(counts[2]) : '–';
  const cntT3 = $('#cntT3');
  if (cntT3) cntT3.textContent = counts ? String(counts[3]) : '–';
  const ckT3 = $('#ckT3');
  if (ckT3) ckT3.textContent = counts && counts[3] > 0 ? 'T3+' : 'T3';

  const degradedBadge = $('#tierDegraded');
  if (degradedBadge) {
    if (view.degraded) {
      degradedBadge.hidden = false;
      degradedBadge.textContent = '降级';
      degradedBadge.title = '会话数据降级：' + view.degraded;
    } else {
      degradedBadge.hidden = true;
      degradedBadge.removeAttribute('title');
    }
  }
  const hhDesc = $('#hhDesc');
  if (hhDesc) hhDesc.textContent = view.kind === 'tiers'
    ? '按层级组织 · 层级快照（无实时状态，M0 需重启）'
    : (view.degraded
      ? '部分会话状态暂不可用'
      : '按层级组织 · 跨机只读');
  const hint = $('#tierHint');
  if (hint) {
    // 0.9.5：底部提示各占一行、超长省略；完整原因进 title（不缩写信息，只压缩常驻占位）。
    hint.textContent = view.degraded
      ? '数据缺口：' + view.degraded.slice(0, 130)
      : '点击节点高亮 T0→… 上级路径 · T2/T3 可折叠 · 远端只读';
    hint.title = view.degraded ? '数据缺口：' + String(view.degraded) : '';
  }
  const sourceHint = $('#tierSourceHint');
  if (sourceHint) {
    if (view.kind === 'butler' && view.source) {
      sourceHint.textContent = '数据：' + (view.source.sessions || '—') + ' + ' + (view.source.states || '—') +
        ' · 跨机只读 · 10 秒刷新';
    } else if (view.source) {
      const remote = Array.isArray(view.source.remote) ? view.source.remote : [];
      const up = remote.filter(function (row) { return row.link === 'up'; }).length;
      sourceHint.textContent = '数据：' + (view.source.local || '—') + ' + 远端 ' + up + '/' + remote.length +
        ' · 层级快照（无状态） · 15 秒刷新';
    } else {
      sourceHint.textContent = '数据：本机会话状态 + 子代理血缘 · 跨机只读';
    }
    sourceHint.title = sourceHint.textContent;
  }
  const drawerCount = $('#drawerCount');
  if (drawerCount) drawerCount.textContent = counts ? 'T1×' + counts[1] : 'T1×—';
  const pillTiers = $('#pillTiers');
  if (pillTiers) pillTiers.textContent = counts
    ? 'T1×' + counts[1] + ' · T2×' + counts[2] + ' · T3+×' + counts[3]
    : '层级不可用';
  renderChrome();
}
