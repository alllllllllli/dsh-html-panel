/* =====================================================================
 * 本机小部件（设置页数据源 + composer 状态条）
 * ===================================================================== */
function renderHostModule() {
  renderChrome();
}

/* =====================================================================
 * 集群拓扑（inline SVG；真实 api/cluster + MOCK 兜底）
 * ===================================================================== */
const TOPO_STATUS = { online: '在线', offline: '离线', unknown: '未知' };
const TOPO_SLOT_IDS = MOCK.topology.nodes.map(function (node) { return node.id; });

function mockView() {
  const topo = MOCK.topology;
  return {
    nodes: topo.nodes.map(function (node) {
      const stateText = TOPO_STATUS[node.status] || '未知';
      return {
        id: node.id, label: node.label, cx: node.cx, cy: node.cy, labelPos: node.labelPos, anchor: node.anchor,
        status: node.status, self: false, statusText: stateText,
        title: node.label + ' · ' + stateText + '（mock 示例）\n角色：' + node.role +
          '\n说明：mock 兜底，未取到真实 interconnect 数据'
      };
    }),
    edges: topo.edges,
    pending: {
      cx: topo.pending.cx, cy: topo.pending.cy, r: topo.pending.r, label: topo.pending.label,
      title: '待接入节点 · 未知（mock 示例）\n说明：mock 兜底，未取到真实 interconnect 数据'
    },
    others: [],
    title: 'DSH 集群拓扑（mock 兜底 · 未取到真实数据）'
  };
}
function realView(data) {
  const topo = MOCK.topology;
  const selfId = data.self.instanceId;
  const peerById = {};
  data.peers.forEach(function (peer) { peerById[peer.instanceId] = peer; });
  const stamp = fmtStamp(data.generatedAt);
  const nodes = topo.nodes.map(function (slot) {
    const isSelf = slot.id === selfId;
    const peer = peerById[slot.id] || null;
    let status;
    let statusText;
    if (isSelf) {
      status = 'online';
      statusText = '在线（本实例）';
    } else if (peer) {
      status = peer.link === 'up' ? 'online' : 'offline';
      statusText = peer.link === 'up' ? '在线（链路 up）' : '离线（链路 down）';
    } else {
      status = 'unknown';
      statusText = '未知（未在 interconnect 配置）';
    }
    const lines = [slot.label + ' · ' + statusText, '实例：' + slot.id + (isSelf ? '（本实例）' : '')];
    if (peer) {
      lines.push('origin：' + (peer.origin || '未配置或无固定 host:port'));
      lines.push('链路：' + (peer.link === 'up' ? 'up' : 'down'));
    } else if (!isSelf) {
      lines.push('说明：未在 interconnect 配置');
    }
    lines.push('角色：' + slot.role);
    if (stamp) lines.push('数据时间：' + stamp);
    return {
      id: slot.id, label: slot.label, cx: slot.cx, cy: slot.cy, labelPos: slot.labelPos, anchor: slot.anchor,
      status: status, statusText: statusText, self: isSelf, title: lines.join('\n')
    };
  });
  const otherParts = data.peers.filter(function (peer) {
    return TOPO_SLOT_IDS.indexOf(peer.instanceId) === -1;
  }).map(function (peer) {
    return peer.instanceId + '（' + (peer.link === 'up' ? 'up' : 'down') + '）';
  });
  if (selfId !== 'unknown' && TOPO_SLOT_IDS.indexOf(selfId) === -1) {
    otherParts.unshift('本实例 ' + selfId + '（up）');
  }
  return {
    nodes: nodes,
    edges: topo.edges,
    pending: {
      cx: topo.pending.cx, cy: topo.pending.cy, r: topo.pending.r, label: topo.pending.label,
      title: '待接入节点 · 未知\n说明：未登记的待接入设备，不在 interconnect 配置中'
    },
    others: otherParts,
    title: 'DSH 集群拓扑 · 真实 interconnect 数据' + (stamp ? '（生成 ' + stamp + '）' : '')
  };
}
function setTopoBadge(kind, text, stamp) {
  const source = $('#topoSource');
  const dot = $('#topoDot');
  const textEl = $('#topoSourceText');
  const stampEl = $('#topoStamp');
  if (source) source.setAttribute('data-state', kind);
  if (dot) dot.className = 'dot ' + (kind === 'real' ? 'run' : (kind === 'mock' ? 'queue' : 'idle'));
  if (textEl) textEl.textContent = text;
  if (stampEl) stampEl.textContent = stamp ? '生成 ' + stamp : '';
}
function renderTopology(view) {
  const NODE_W = 192;
  const NODE_H = 60;
  const NODE_RX = 14;
  const byId = {};
  view.nodes.forEach(function (node) { byId[node.id] = node; });

  const edges = $('#topoEdges');
  const nodes = $('#topoNodes');
  if (!edges || !nodes) return;
  edges.innerHTML = view.edges.map(function (pair) {
    const a = byId[pair[0]];
    const b = byId[pair[1]];
    if (!a || !b) return '';
    return '<line class="edge" x1="' + a.cx + '" y1="' + a.cy + '" x2="' + b.cx + '" y2="' + b.cy + '"></line>';
  }).join('');

  nodes.innerHTML = view.nodes.map(function (node) {
    const x = node.cx - NODE_W / 2;
    const y = node.cy - NODE_H / 2;
    const labelX = node.anchor === 'middle' ? node.cx : (node.anchor === 'start' ? x : x + NODE_W);
    const labelY = node.labelPos === 'above' ? y - 12 : y + NODE_H + 22;
    return '<g class="node" tabindex="0" role="img" aria-label="' + esc(node.label + '，' + node.statusText) + '">' +
      '<title>' + esc(node.title) + '</title>' +
      '<text class="node-label" x="' + labelX + '" y="' + labelY + '" text-anchor="' + node.anchor + '">' + esc(node.label) + '</text>' +
      '<rect class="node-rect ' + node.status + '" x="' + x + '" y="' + y + '" width="' + NODE_W + '" height="' + NODE_H + '" rx="' + NODE_RX + '"></rect>' +
    '</g>';
  }).join('');

  const pending = view.pending;
  nodes.insertAdjacentHTML('beforeend',
    '<g class="pending" tabindex="0" role="img" aria-label="待接入节点，未知">' +
      '<title>' + esc(pending.title) + '</title>' +
      '<circle class="pending-dot" cx="' + pending.cx + '" cy="' + pending.cy + '" r="' + pending.r + '"></circle>' +
      '<text class="pending-label" x="' + (pending.cx + pending.r + 10) + '" y="' + (pending.cy + 4) + '">' + esc(pending.label) + ' · 未知</text>' +
    '</g>');

  const topoTitle = $('#topoTitle');
  if (topoTitle) topoTitle.textContent = view.title;

  const others = $('#topoOthers');
  if (others) {
    if (view.others.length === 0) {
      others.hidden = true;
      others.textContent = '';
    } else {
      others.hidden = false;
      others.textContent = '其它已配置对端：' + view.others.join('、');
    }
  }
}
function devRow(label, instance, stateText, cls, origin, role) {
  const dotClass = cls === 'up' ? 'run' : (cls === 'down' ? 'idle' : 'unknown');
  return '<div class="dev-row" title="' + esc(role || '') + '">' +
    '<i class="dot ' + dotClass + '" aria-hidden="true"></i>' +
    '<b>' + esc(label) + '</b>' +
    '<span class="dev-id">' + esc(instance) + '</span>' +
    '<span class="dev-origin">' + esc(origin || '—') + '</span>' +
    '<span class="dev-link ' + cls + '">' + esc(stateText) + '</span>' +
  '</div>';
}
function renderClusterList() {
  const container = $('#clusterList');
  if (!container) return;
  const cluster = state.cluster;
  if (cluster.kind === 'loading') {
    container.innerHTML = '<p class="empty-hint">载入中…</p>';
    return;
  }
  let selfId = null;
  const peerById = {};
  if (cluster.kind === 'real') {
    selfId = cluster.data.self.instanceId;
    cluster.data.peers.forEach(function (peer) { peerById[peer.instanceId] = peer; });
  }
  const rows = [];
  MOCK.topology.nodes.forEach(function (slot) {
    const isSelf = slot.id === selfId;
    const peer = peerById[slot.id] || null;
    let stateText = '未在 interconnect 配置';
    let cls = 'unknown';
    let origin = '';
    if (cluster.kind === 'mock') {
      stateText = 'mock 兜底 · ' + cluster.reason;
      origin = '—';
    } else if (isSelf) {
      stateText = '本实例';
      cls = 'up';
      origin = '—';
    } else if (peer) {
      stateText = peer.link === 'up' ? '链路 up' : '链路 down';
      cls = peer.link;
      origin = peer.origin || '未配置或动态';
    }
    rows.push(devRow(slot.label, slot.id, stateText, cls, origin, slot.role));
  });
  Object.keys(peerById).forEach(function (instanceId) {
    if (TOPO_SLOT_IDS.indexOf(instanceId) !== -1) return;
    const peer = peerById[instanceId];
    rows.push(devRow(instanceId, instanceId, peer.link === 'up' ? '链路 up' : '链路 down', peer.link, peer.origin || '未配置或动态', '其它已配置对端'));
  });
  container.innerHTML = rows.join('') || '<p class="empty-hint">没有可显示的设备</p>';
}
function renderClusterModule() {
  const cluster = state.cluster;
  if (cluster.kind === 'real') {
    renderTopology(realView(cluster.data));
    setTopoBadge('real', '真实 · interconnect', fmtStamp(cluster.data.generatedAt));
  } else if (cluster.kind === 'mock') {
    renderTopology(mockView());
    setTopoBadge('mock', 'mock 兜底 · 真实数据不可用：' + cluster.reason, '');
  } else {
    renderTopology(mockView());
    setTopoBadge('loading', '真实数据载入中…', '');
  }
  renderClusterList();
}
