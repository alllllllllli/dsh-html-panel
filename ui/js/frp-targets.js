/* =====================================================================
 * 1.4.0：frp 公网目标（设置页；GET/POST api/butler/frp）
 *
 * 数据来自 GET api/butler/frp（每台 peer 的 configured / override /
 * effective / source）；保存走 POST api/butler/frp（带页面注入 token，只写
 * $DSH_HOME/dsh-html-panel/frp-targets.json，覆盖优先于 cordis.patch.yml）。
 *
 * 诚实口径：
 *   - 保存响应 apply:"async"：承载层异步重连，不假装即时生效；行内结果列写
 *     「已保存（异步重连）」，实际生效看刷新后的「生效目标」；
 *   - 「清除」= POST null 删除覆盖 → 回落配置文件里的 peer.frp；
 *   - 校验失败 / 无 token 一律显示宿主返回的 reason，不偷偷保存。
 * ===================================================================== */
const FRP_MODE_TEXT = { tcp: 'tcp（原始转发）', http: 'http（改写 Host）', https: 'https（TLS + 改写 Host）' };

/* __DSHHP_FRP_BEGIN__ */
/** frp 快照 → 每台 peer 一行的展示/表单模型（纯函数，无 DOM；check-page 会抽出来跑）。 */
function frpRowsOf(snapshot) {
  var MODES = ['tcp', 'http', 'https'];
  function targetText(value) {
    if (!value || typeof value !== 'object') return '';
    var host = typeof value.remoteHost === 'string' ? value.remoteHost : '';
    var port = typeof value.remotePort === 'number' && value.remotePort > 0 ? value.remotePort : 0;
    if (host === '' || port === 0) return '';
    var mode = MODES.indexOf(value.mode) !== -1 ? value.mode : 'tcp';
    return host + ':' + port + ' · ' + mode;
  }
  var peers = snapshot && typeof snapshot === 'object' && Array.isArray(snapshot.peers) ? snapshot.peers : [];
  return peers.map(function (peer) {
    var src = peer && typeof peer === 'object' ? peer : {};
    var hasOverride = !!src.override && typeof src.override === 'object';
    var effective = src.effective && typeof src.effective === 'object' ? src.effective : null;
    var input = hasOverride ? src.override : (effective || {});
    var source = src.source === 'override' ? 'override' : (src.source === 'config' ? 'config' : 'none');
    return {
      name: typeof src.name === 'string' ? src.name : '',
      source: source,
      sourceText: source === 'override' ? '设置页覆盖' : (source === 'config' ? '配置文件' : '未设置'),
      configuredText: targetText(src.configured) || '未配置',
      overrideText: targetText(src.override) || '无覆盖',
      effectiveText: targetText(src.effective) || '未设置',
      hasOverride: hasOverride,
      host: typeof input.remoteHost === 'string' ? input.remoteHost : '',
      port: typeof input.remotePort === 'number' && input.remotePort > 0 ? String(input.remotePort) : '',
      mode: MODES.indexOf(input.mode) !== -1 ? input.mode : 'tcp',
      modes: MODES.slice()
    };
  });
}
/** 行内表单 → POST api/butler/frp 负载（纯函数；clear=true 发 null 删除覆盖）。 */
function frpPayloadOf(name, input) {
  var fields = input && typeof input === 'object' ? input : {};
  var devices = {};
  if (fields.clear === true) {
    devices[name] = null;
    return { ok: true, payload: { devices: devices } };
  }
  var host = typeof fields.host === 'string' ? fields.host.trim() : '';
  var portText = typeof fields.port === 'string' ? fields.port.trim() : '';
  if (host === '') return { ok: false, reason: '公网地址不能为空（要删除覆盖请点「清除」）' };
  if (!/^\d{1,5}$/.test(portText)) return { ok: false, reason: '端口必须是 1-65535 的整数' };
  var port = Number(portText);
  if (port < 1 || port > 65535) return { ok: false, reason: '端口必须是 1-65535 的整数' };
  if (fields.mode !== 'tcp' && fields.mode !== 'http' && fields.mode !== 'https') {
    return { ok: false, reason: '模式只能是 tcp / http / https' };
  }
  devices[name] = { remoteHost: host, remotePort: port, mode: fields.mode };
  return { ok: true, payload: { devices: devices } };
}
/* __DSHHP_FRP_END__ */

/** 渲染 frp 目标卡片：提示行 + 每台 peer 一行（行数 = 快照 peers 数）。 */
function renderFrp() {
  const hint = $('#frpHint');
  const table = $('#frpTable');
  const refresh = $('#frpRefresh');
  const real = state.frp.kind === 'real' && state.frp.data && typeof state.frp.data === 'object';
  const data = real ? state.frp.data : null;
  if (hint) {
    if (real) {
      const source = data.targetsSource && typeof data.targetsSource === 'object' ? data.targetsSource : {};
      const targets = data.targets && typeof data.targets === 'object' ? data.targets : {};
      const count = Object.keys(targets).length;
      const sourceText = source.source === 'file'
        ? '覆盖文件正常'
        : shortReason(source.reason || '覆盖文件未就绪（全部用配置文件）');
      hint.textContent = '数据：api/butler/frp · 覆盖 ' + count + ' 台 · ' + sourceText +
        (state.frp.reason ? ' · 上次刷新失败：' + shortReason(state.frp.reason) : '');
    } else {
      hint.textContent = state.frp.kind === 'loading'
        ? '载入中…'
        : '不可用 · ' + shortReason(state.frp.reason || '原因未给出');
    }
  }
  if (refresh) refresh.disabled = state.frp.kind === 'loading' || state.frp.saving !== '';
  if (!table) return;
  Array.prototype.slice.call(table.querySelectorAll('.frp-row:not(.frp-th)')).forEach(function (row) { row.remove(); });
  Array.prototype.slice.call(table.querySelectorAll('.route-empty')).forEach(function (node) { node.remove(); });
  if (!real) {
    const empty = document.createElement('p');
    empty.className = 'route-empty';
    empty.textContent = state.frp.kind === 'loading' ? '载入中…' : '读不到 frp 目标快照：' + shortReason(state.frp.reason || '原因未给出');
    table.appendChild(empty);
    return;
  }
  const rows = frpRowsOf(data);
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'route-empty';
    empty.textContent = '没有已配置的设备：先在 cordis.patch.yml 的 irohLink.peers 里配好 peer';
    table.appendChild(empty);
    return;
  }
  rows.forEach(function (view) {
    const busy = state.frp.saving === view.name;
    const row = document.createElement('div');
    row.className = 'frp-row';
    row.setAttribute('data-device', view.name);
    row.setAttribute('role', 'row');

    const nameCell = document.createElement('span');
    nameCell.className = 'frp-name';
    nameCell.setAttribute('role', 'cell');
    const name = document.createElement('b');
    name.textContent = view.name || '—';
    name.title = view.name;
    nameCell.appendChild(name);
    const tag = document.createElement('span');
    tag.className = 'route-tag';
    tag.textContent = view.sourceText;
    tag.title = '配置文件：' + view.configuredText + ' · 设置页覆盖：' + view.overrideText;
    nameCell.appendChild(tag);

    const hostInput = document.createElement('input');
    hostInput.type = 'text';
    hostInput.className = 'frp-input frp-host';
    hostInput.maxLength = 253;
    hostInput.placeholder = 'xxx.sakurafrp.cc';
    hostInput.value = view.host;
    hostInput.setAttribute('aria-label', view.name + ' 的 frp 公网地址');
    hostInput.disabled = busy;

    const portInput = document.createElement('input');
    portInput.type = 'text';
    portInput.inputMode = 'numeric';
    portInput.className = 'frp-input frp-port';
    portInput.maxLength = 5;
    portInput.placeholder = '12345';
    portInput.value = view.port;
    portInput.setAttribute('aria-label', view.name + ' 的 frp 公网端口');
    portInput.disabled = busy;

    const modeCell = document.createElement('span');
    modeCell.setAttribute('role', 'cell');
    const modeSelect = document.createElement('select');
    modeSelect.className = 'route-select frp-mode';
    modeSelect.setAttribute('aria-label', view.name + ' 的 frp 转发模式');
    modeSelect.disabled = busy;
    view.modes.forEach(function (mode) {
      const option = document.createElement('option');
      option.value = mode;
      option.textContent = FRP_MODE_TEXT[mode] || mode;
      modeSelect.appendChild(option);
    });
    modeSelect.value = view.mode;
    modeCell.appendChild(modeSelect);

    const opCell = document.createElement('span');
    opCell.className = 'frp-ops';
    opCell.setAttribute('role', 'cell');
    const saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.className = 'btn frp-save';
    saveButton.textContent = busy ? '保存中' : '保存';
    saveButton.title = '保存为设置页覆盖（POST api/butler/frp，只写 frp-targets.json）；承载层异步重连';
    saveButton.disabled = busy;
    saveButton.setAttribute('data-device', view.name);
    opCell.appendChild(saveButton);
    const clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.className = 'btn frp-clear';
    clearButton.textContent = '清除';
    clearButton.title = view.hasOverride ? '删除设置页覆盖，回落到 cordis.patch.yml 的配置' : '没有设置页覆盖可清除（当前来自配置文件或未设置）';
    clearButton.disabled = busy || !view.hasOverride;
    clearButton.setAttribute('data-device', view.name);
    opCell.appendChild(clearButton);

    const msg = document.createElement('span');
    msg.className = 'frp-msg';
    msg.setAttribute('role', 'cell');
    const rowMsg = state.frp.rowMsg[view.name];
    if (rowMsg && typeof rowMsg.text === 'string') {
      msg.textContent = rowMsg.text + ' · 生效：' + view.effectiveText + '（' + view.sourceText + '）';
      if (rowMsg.tone) msg.setAttribute('data-tone', rowMsg.tone);
    } else {
      msg.textContent = '生效：' + view.effectiveText + '（' + view.sourceText + '）';
    }
    msg.title = msg.textContent;

    row.appendChild(nameCell);
    row.appendChild(hostInput);
    row.appendChild(portInput);
    row.appendChild(modeCell);
    row.appendChild(opCell);
    row.appendChild(msg);
    table.appendChild(row);
  });
}

/** 读一次 frp 目标快照；失败保留旧数据（只更新提示行的上次失败原因）。 */
async function loadFrp(options) {
  const quiet = !!(options && options.quiet);
  try {
    const data = await fetchJson('api/butler/frp', 5000);
    if (!data || typeof data !== 'object' || data.ok !== true || !Array.isArray(data.peers)) throw new Error('结构不符');
    state.frp.kind = 'real';
    state.frp.data = data;
    state.frp.reason = '';
    state.frp.lastAt = Date.now();
  } catch (error) {
    const reason = shortReason(error);
    if (state.frp.kind === 'real' && state.frp.data) {
      state.frp.reason = reason;
    } else {
      state.frp.kind = 'missing';
      state.frp.reason = reason;
    }
    if (!quiet) toast('frp 目标读取失败：' + reason.slice(0, 60));
  }
  renderFrp();
  markState();
  return state.frp.kind === 'real';
}

/** 保存/清除一台设备的 frp 覆盖（POST api/butler/frp，带注入 token）。 */
async function saveFrpTarget(name, input, label) {
  if (!name) return false;
  if (INJECTED_WRITE === null || typeof INJECTED_WRITE.token !== 'string' || INJECTED_WRITE.token === '') {
    toast('页面没有拿到写通道 token（需重启 DSH 后重新加载页面）');
    return false;
  }
  if (state.frp.saving !== '') return false;
  const planned = frpPayloadOf(name, input);
  if (planned.ok !== true) {
    state.frp.rowMsg[name] = { text: planned.reason, tone: 'bad' };
    renderFrp();
    toast(planned.reason);
    return false;
  }
  state.frp.saving = name;
  delete state.frp.rowMsg[name];
  renderFrp();
  let ok = false;
  try {
    const response = await fetch('api/butler/frp', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-butler-write-token': INJECTED_WRITE.token
      },
      body: JSON.stringify(planned.payload),
      signal: timeoutSignal(8000)
    });
    let data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    if (response.ok && data && data.ok === true) {
      ok = true;
      const changed = data.changed === true;
      const message = changed
        ? '已保存；承载层异步重连（刷新确认生效目标）'
        : '已保存；目标没有变化（未触发重连）';
      state.frp.rowMsg[name] = { text: message, tone: 'ok' };
      toast(label + (changed ? '已保存；异步重连中（刷新可确认）' : '没有变化'));
    } else {
      const reason = data && typeof data.reason === 'string' ? data.reason : ('宿主拒绝（HTTP ' + response.status + '）');
      const text = '失败：' + String(reason).slice(0, 100);
      state.frp.rowMsg[name] = { text: text, tone: 'bad' };
      toast('保存失败：' + String(reason).slice(0, 80));
    }
  } catch (error) {
    const reason = shortReason(error);
    state.frp.rowMsg[name] = { text: '失败：' + reason, tone: 'bad' };
    toast('保存失败：' + reason);
  } finally {
    state.frp.saving = '';
    renderFrp();
  }
  if (ok) await loadFrp({ quiet: true });
  return ok;
}

/** 设置页「frp 公网目标」的监听：行内保存 / 清除 + 刷新。 */
function initFrpSettings() {
  const table = $('#frpTable');
  if (table) {
    table.addEventListener('click', function (event) {
      const button = event.target && event.target.closest ? event.target.closest('.frp-save, .frp-clear') : null;
      if (!button || button.disabled) return;
      const row = button.closest('.frp-row');
      if (!row) return;
      const name = button.getAttribute('data-device') || '';
      if (name === '') return;
      if (button.classList.contains('frp-clear')) {
        saveFrpTarget(name, { clear: true }, name + ' 清除覆盖');
        return;
      }
      const hostInput = row.querySelector('.frp-host');
      const portInput = row.querySelector('.frp-port');
      const modeSelect = row.querySelector('.frp-mode');
      saveFrpTarget(name, {
        host: hostInput ? hostInput.value : '',
        port: portInput ? portInput.value : '',
        mode: modeSelect ? modeSelect.value : ''
      }, name + ' 目标');
    });
  }
  const refresh = $('#frpRefresh');
  if (refresh) {
    refresh.addEventListener('click', function () {
      state.frp.rowMsg = {};
      loadFrp().then(function (ok) {
        if (ok) toast('frp 目标已刷新');
      });
    });
  }
}
