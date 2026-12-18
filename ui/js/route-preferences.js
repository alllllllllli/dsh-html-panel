/* =====================================================================
 * 1.3.0：网络连接路线（设置页）
 *
 * 数据来自 GET api/butler/route（每台设备的实际路线 / 健康 / 探活延迟 / 偏好 / 可选
 * mode / 最近失败原因）；下拉保存走 POST api/butler/route（唯一写盘点，只写
 * $DSH_HOME/dsh-html-panel/route-prefs.json），带页面注入 token。
 *
 * 诚实口径：
 *   - POST 只保存**偏好**，承载层按偏好重连是异步的（响应 apply:"async"）→ 保存后
 *     不假装即时生效，而是提示「异步生效」，并自动跑一次「测试」；
 *   - 「测试」= 轮询 GET 直到该设备的实际路线等于偏好（或 6 秒超时），成功/超时都
 *     写回行内（已生效 / 未生效 + 最近一次原因）；
 *   - 外部链路设备（managed:false，例如 s5 的 adb 转发）只展示、不给切换（下拉与
 *     测试按钮禁用并写明原因）——不伪造本插件没有的切换能力。
 * ===================================================================== */
/** 「测试」轮询上限 / 间隔：POST 后实际路线是异步生效的，给足 6 秒。 */
const ROUTE_TEST_TIMEOUT_MS = 6000;
const ROUTE_TEST_INTERVAL_MS = 500;
const ROUTE_MODE_TEXT = { auto: '自动', iroh: 'iroh', ssh: 'ssh', frp: 'frp', adb: 'adb' };

/* __DSHHP_ROUTE_BEGIN__ */
/** 路线快照 → 每台设备一行的展示模型（纯函数，无 DOM/全局；tools/check-page.mjs 会抽出来跑）。 */
function routeRowsOf(snapshot) {
  var ROUTE_MODES = ['auto', 'iroh', 'ssh', 'frp', 'adb'];
  var list = snapshot && typeof snapshot === 'object' && Array.isArray(snapshot.devices) ? snapshot.devices : [];
  return list.map(function (device) {
    var source = device && typeof device === 'object' ? device : {};
    var managed = source.managed === true;
    var actual = source.actual && typeof source.actual === 'object' ? source.actual : {};
    var modes = Array.isArray(source.availableModes) ? source.availableModes.filter(function (mode) {
      return typeof mode === 'string' && ROUTE_MODES.indexOf(mode) !== -1;
    }) : [];
    if (modes.length === 0) modes = ['auto'];
    var preference = typeof source.preference === 'string' && ROUTE_MODES.indexOf(source.preference) !== -1
      ? source.preference : 'auto';
    // 外部链路可能存了不可选的偏好：如实回显，不偷偷改写成 auto。
    if (modes.indexOf(preference) === -1) modes = modes.concat([preference]);
    var latency = typeof source.latencyMs === 'number' && isFinite(source.latencyMs) && source.latencyMs >= 0
      ? Math.round(source.latencyMs) : null;
    var reason = '';
    var reasonTone = '';
    if (typeof source.degradedReason === 'string' && source.degradedReason !== '') {
      reason = source.degradedReason;
      reasonTone = 'warn';
    } else if (typeof source.lastError === 'string' && source.lastError !== '') {
      reason = source.lastError;
      reasonTone = 'bad';
    } else if (typeof source.note === 'string' && source.note !== '') {
      reason = source.note;
    }
    var health = typeof source.health === 'string' && source.health !== '' ? source.health : 'unknown';
    return {
      name: typeof source.name === 'string' ? source.name : '',
      managed: managed,
      manageText: managed ? '托管' : '外部',
      health: health,
      actualMode: typeof actual.mode === 'string' && actual.mode !== '' ? actual.mode : '',
      actualSource: typeof actual.source === 'string' ? actual.source : '',
      fallback: actual.fallback === true,
      latencyMs: latency,
      latencyText: latency === null ? '—' : latency + ' ms',
      preference: preference,
      preferenceSource: typeof source.preferenceSource === 'string' ? source.preferenceSource : 'auto',
      modes: modes,
      reason: reason,
      reasonTone: reasonTone
    };
  });
}
/** 全局默认策略的候选：auto + 所有托管设备可选 mode 的并集（再补当前 default）。 */
function routeGlobalModes(snapshot) {
  var ROUTE_MODES = ['auto', 'iroh', 'ssh', 'frp', 'adb'];
  var modes = ['auto'];
  var devices = snapshot && typeof snapshot === 'object' && Array.isArray(snapshot.devices) ? snapshot.devices : [];
  devices.forEach(function (device) {
    if (!device || device.managed !== true || !Array.isArray(device.availableModes)) return;
    device.availableModes.forEach(function (mode) {
      if (typeof mode === 'string' && ROUTE_MODES.indexOf(mode) !== -1 && modes.indexOf(mode) === -1) modes.push(mode);
    });
  });
  var fallbackMode = snapshot && snapshot.prefs && typeof snapshot.prefs.default === 'string' ? snapshot.prefs.default : 'auto';
  if (ROUTE_MODES.indexOf(fallbackMode) !== -1 && modes.indexOf(fallbackMode) === -1) modes.push(fallbackMode);
  return modes;
}
/* __DSHHP_ROUTE_END__ */

/** 当前快照里的设备原始列表。 */
function routeDeviceList() {
  return state.route.kind === 'real' && state.route.data && Array.isArray(state.route.data.devices)
    ? state.route.data.devices : [];
}
/** 按名字取一台设备的展示模型（找不到 null）。 */
function routeRowByName(name) {
  const rows = routeRowsOf({ devices: routeDeviceList() });
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].name === name) return rows[i];
  }
  return null;
}

/** 渲染网络路线卡片：提示行 + 全局默认下拉 + 每设备一行（行数 = 快照 devices 数）。 */
function renderRoute() {
  const hint = $('#routeHint');
  const table = $('#routeTable');
  const globalSelect = $('#routeDefault');
  const refresh = $('#routeRefresh');
  const real = state.route.kind === 'real' && state.route.data && typeof state.route.data === 'object';
  const data = real ? state.route.data : null;

  if (hint) {
    if (real) {
      const carrier = data.carrier && typeof data.carrier === 'object' ? data.carrier : {};
      const source = data.prefsSource && typeof data.prefsSource === 'object' ? data.prefsSource : {};
      const carrierText = carrier.configured
        ? (carrier.started ? '运行中 · ' : '未启动 · ') + (carrier.transport || '—') +
          (carrier.fallbackTransport ? ' / 回退 ' + carrier.fallbackTransport : '')
        : '未启用（config.irohLink.enabled 未开）';
      const sourceText = source.source === 'file'
        ? '偏好文件正常'
        : (source.reason || '偏好文件未就绪（默认 auto）');
      hint.textContent = '数据：api/butler/route · 载波 ' + carrierText + ' · ' + sourceText +
        (state.route.reason ? ' · 上次刷新失败：' + shortReason(state.route.reason) : '');
    } else {
      hint.textContent = state.route.kind === 'loading'
        ? '载入中…'
        : '不可用 · ' + shortReason(state.route.reason || '原因未给出');
    }
  }
  if (refresh) refresh.disabled = state.route.kind === 'loading' || state.route.saving;
  if (globalSelect) {
    globalSelect.textContent = '';
    const modes = routeGlobalModes(data);
    modes.forEach(function (mode) {
      const option = document.createElement('option');
      option.value = mode;
      option.textContent = mode === 'auto' ? '自动（按配置）' : (ROUTE_MODE_TEXT[mode] || mode);
      globalSelect.appendChild(option);
    });
    const defaultMode = real && data.prefs && typeof data.prefs.default === 'string' ? data.prefs.default : 'auto';
    globalSelect.value = modes.indexOf(defaultMode) !== -1 ? defaultMode : 'auto';
    globalSelect.disabled = !real || state.route.saving;
  }
  if (!table) return;
  // 只保留表头（.route-th），数据行每次按快照重建：行数严格等于设备数。
  Array.prototype.slice.call(table.querySelectorAll('.route-row:not(.route-th)')).forEach(function (row) { row.remove(); });
  Array.prototype.slice.call(table.querySelectorAll('.route-empty')).forEach(function (node) { node.remove(); });
  if (!real) {
    const empty = document.createElement('p');
    empty.className = 'route-empty';
    empty.textContent = state.route.kind === 'loading' ? '载入中…' : '读不到设备路线：' + shortReason(state.route.reason || '原因未给出');
    table.appendChild(empty);
    return;
  }
  const rows = routeRowsOf(data);
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'route-empty';
    empty.textContent = '没有可显示的设备：interconnect 与载波配置都是空的';
    table.appendChild(empty);
    return;
  }
  rows.forEach(function (view) {
    const testing = state.route.testing[view.name] || null;
    const row = document.createElement('div');
    row.className = 'route-row';
    row.setAttribute('data-device', view.name);
    row.setAttribute('role', 'row');

    const nameCell = document.createElement('span');
    nameCell.className = 'route-name';
    nameCell.setAttribute('role', 'cell');
    const name = document.createElement('b');
    name.textContent = view.name || '—';
    name.title = view.name;
    nameCell.appendChild(name);
    const tag = document.createElement('span');
    tag.className = 'route-tag';
    tag.textContent = view.manageText;
    nameCell.appendChild(tag);

    const actual = document.createElement('span');
    actual.className = 'route-actual' + (view.health === 'up' ? ' up' : (view.health === 'degraded' ? ' degraded' : (view.health === 'down' || view.health === 'unknown' ? ' down' : '')));
    actual.setAttribute('role', 'cell');
    actual.textContent = (view.actualMode || '未知') + (view.fallback ? ' · 回退' : '');
    const rtt = document.createElement('span');
    rtt.className = 'route-rtt';
    rtt.textContent = view.latencyMs === null ? '' : view.latencyText;
    actual.appendChild(rtt);
    actual.title = (view.actualMode || '未知') + (view.actualSource === 'external' ? '（外部链路）' : '') +
      ' · 健康 ' + view.health + ' · 延迟 ' + view.latencyText;

    const modeCell = document.createElement('span');
    modeCell.setAttribute('role', 'cell');
    const select = document.createElement('select');
    select.className = 'route-select';
    select.setAttribute('data-device', view.name);
    select.setAttribute('aria-label', view.name + ' 的路线偏好');
    select.disabled = !view.managed || state.route.saving;
    if (!view.managed) select.title = '外部链路（不由本插件承载）：只观测，不能在这里切换';
    view.modes.forEach(function (mode) {
      const option = document.createElement('option');
      option.value = mode;
      option.textContent = mode === 'auto' ? '自动' : ((ROUTE_MODE_TEXT[mode] || mode) + (view.managed ? '' : '（外部）'));
      select.appendChild(option);
    });
    select.value = view.preference;
    modeCell.appendChild(select);

    const opCell = document.createElement('span');
    opCell.setAttribute('role', 'cell');
    const testButton = document.createElement('button');
    testButton.type = 'button';
    testButton.className = 'btn route-test';
    testButton.setAttribute('data-device', view.name);
    testButton.textContent = testing && testing.status === 'testing' ? '测试中' : '测试';
    testButton.title = view.managed
      ? '轮询实际路线直到与偏好一致（最多 ' + (ROUTE_TEST_TIMEOUT_MS / 1000) + ' 秒）'
      : '外部链路没有本插件的隧道可测';
    testButton.disabled = !view.managed || state.route.saving || (testing && testing.status === 'testing');
    opCell.appendChild(testButton);

    const reason = document.createElement('span');
    reason.className = 'route-reason';
    reason.setAttribute('role', 'cell');
    let reasonText = view.reason || '—';
    let reasonTone = view.reasonTone;
    if (testing) {
      if (testing.status === 'testing') {
        reasonText = '检测中…（实际路线异步生效）';
        reasonTone = '';
      } else if (testing.status === 'ok') {
        reasonText = '已生效：' + (testing.actual || '—') +
          (testing.latencyText && testing.latencyText !== '—' ? ' · ' + testing.latencyText : '');
        reasonTone = 'ok';
      } else if (testing.status === 'timeout') {
        reasonText = '未生效：最近仍是 ' + (testing.actual || '未知') +
          (testing.reason ? ' · ' + testing.reason : '');
        reasonTone = 'warn';
      }
    }
    reason.textContent = reasonText;
    if (reasonTone) reason.setAttribute('data-tone', reasonTone);
    reason.title = reasonText;

    row.appendChild(nameCell);
    row.appendChild(actual);
    row.appendChild(modeCell);
    row.appendChild(opCell);
    row.appendChild(reason);
    table.appendChild(row);
  });
}

/** 读一次路线快照；失败时保留旧数据（只更新提示行的上次失败原因）。 */
async function loadRoute(options) {
  const quiet = !!(options && options.quiet);
  try {
    const data = await fetchJson('api/butler/route', 5000);
    if (!data || typeof data !== 'object' || !Array.isArray(data.devices)) throw new Error('结构不符');
    state.route.kind = 'real';
    state.route.data = data;
    state.route.reason = '';
    state.route.lastAt = Date.now();
  } catch (error) {
    const reason = shortReason(error);
    if (state.route.kind === 'real' && state.route.data) {
      state.route.reason = reason;        // 保留上一次真实数据，不白屏
    } else {
      state.route.kind = 'missing';
      state.route.reason = reason;
    }
    if (!quiet) toast('网络路线读取失败：' + reason.slice(0, 60));
  }
  renderRoute();
  markState();
  return state.route.kind === 'real';
}

/** 保存偏好（POST api/butler/route，带注入 token）。返回是否成功。 */
async function saveRoutePrefs(payload, label) {
  if (INJECTED_WRITE === null || typeof INJECTED_WRITE.token !== 'string' || INJECTED_WRITE.token === '') {
    toast('页面没有拿到写通道 token（需重启 DSH 后重新加载页面）');
    return false;
  }
  if (state.route.saving) return false;
  state.route.saving = true;
  renderRoute();
  let ok = false;
  try {
    const response = await fetch('api/butler/route', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-butler-write-token': INJECTED_WRITE.token
      },
      body: JSON.stringify(payload),
      signal: timeoutSignal(8000)
    });
    let data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    if (response.ok && data && data.ok === true) {
      ok = true;
      toast(label + '已保存；实际路线异步生效（点「测试」可确认）');
      await loadRoute({ quiet: true });
    } else {
      const reason = data && typeof data.reason === 'string' ? data.reason : ('宿主拒绝（HTTP ' + response.status + '）');
      toast('保存失败：' + String(reason).slice(0, 80));
    }
  } catch (error) {
    toast('保存失败：' + shortReason(error));
  } finally {
    state.route.saving = false;
    renderRoute();
  }
  return ok;
}

/** 「测试」：轮询实际路线直到等于偏好（或超时），结果如实写回行内。 */
async function testRouteDevice(name) {
  if (!name) return;
  const existing = state.route.testing[name];
  if (existing && existing.status === 'testing') return;
  const startRow = routeRowByName(name);
  if (!startRow) { toast('设备不在当前路线快照里：' + name); return; }
  if (!startRow.managed) { toast('外部链路（' + name + '）不归本插件承载，无法测试切换'); return; }
  state.route.testing[name] = { status: 'testing', startedAt: Date.now(), actual: '', latencyText: '', reason: '' };
  renderRoute();
  const deadline = Date.now() + ROUTE_TEST_TIMEOUT_MS;
  let latest = startRow;
  while (Date.now() < deadline) {
    await new Promise(function (resolve) { setTimeout(resolve, ROUTE_TEST_INTERVAL_MS); });
    await loadRoute({ quiet: true });
    const current = routeRowByName(name);
    if (!current) break;
    latest = current;
    const wanted = current.preference === 'auto' ? '' : current.preference;
    const matched = wanted === '' ? current.actualMode !== '' : current.actualMode === wanted;
    if (matched) {
      state.route.testing[name] = { status: 'ok', actual: current.actualMode, latencyText: current.latencyText, reason: '' };
      renderRoute();
      toast(name + ' 已切到 ' + current.actualMode + (current.latencyMs === null ? '' : '（' + current.latencyText + '）'));
      return;
    }
  }
  state.route.testing[name] = { status: 'timeout', actual: latest.actualMode, latencyText: latest.latencyText, reason: latest.reason };
  renderRoute();
  toast(name + ' 未在 ' + Math.round(ROUTE_TEST_TIMEOUT_MS / 1000) + ' 秒内生效：最近仍是 ' + (latest.actualMode || '未知'));
}

/** 设置页「网络路线」的监听：全局默认下拉 + 行内下拉（POST）+ 测试/刷新按钮。 */
function initRouteSettings() {
  const globalSelect = $('#routeDefault');
  if (globalSelect) {
    globalSelect.addEventListener('change', function () {
      // 全局默认影响所有托管设备：只保存并提示异步生效；逐台确认交给行内「测试」
      // （避免一次改动同时开 N 条轮询把 GET 打满）。
      saveRoutePrefs({ default: globalSelect.value }, '默认策略 ');
    });
  }
  const table = $('#routeTable');
  if (table) {
    table.addEventListener('change', function (event) {
      const select = event.target && event.target.closest ? event.target.closest('.route-select') : null;
      if (!select) return;
      const name = select.getAttribute('data-device') || '';
      if (name === '') return;
      const payload = { devices: {} };
      payload.devices[name] = { mode: select.value };
      saveRoutePrefs(payload, name + ' 路线 ').then(function (ok) {
        if (ok) void testRouteDevice(name);   // 保存后自动轮询一次实际路线（异步生效）
      });
    });
    table.addEventListener('click', function (event) {
      const button = event.target && event.target.closest ? event.target.closest('.route-test') : null;
      if (!button || button.disabled) return;
      const name = button.getAttribute('data-device') || '';
      if (name !== '') void testRouteDevice(name);
    });
  }
  const refresh = $('#routeRefresh');
  if (refresh) {
    refresh.addEventListener('click', function () {
      loadRoute().then(function (ok) {
        if (ok) toast('网络路线已刷新');
      });
    });
  }
}
