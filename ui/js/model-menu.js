/* =====================================================================
 * 0.9.2：composer 模型选择（官方 sessionController.modelCatalog/selectModel）
 *
 * 官方参考（_cq 解包源码）：
 *   - session-controller/src/index.ts:343 modelCatalog()：provider 分组 + default
 *   - session-controller/src/index.ts:316 selectModel({sessionId,provider,model,
 *     reasoningEffort?})：切当前会话模型，返回归一化 selected
 *   - 当前模型：sessionController.list() 的 projections.values.modelSelection
 *     （官方 dsh-agent 投影 wire view { lastUsed, next }），由 Host 路由读出
 * 权限：官方 permission-presets 只有只读 catalog Remote，没有「给已有会话切
 *   预设」的远程方法（见 _cq/dsh-api-remotes/src/client/index.ts:25），所以这里
 *   只做只读徽标，不留 disabled 假按钮。
 * 附件：官方 composer 支持上传，但本面板本轮不做；按钮明确 disabled。
 * ===================================================================== */
state.model = {
  catalog: null,
  current: null,
  currentSource: '',
  permission: '',
  loading: false,
  error: '',
  unavailable: false,
  open: false
};
state.confirm = { kind: 'say' };

/** provider/model/reasoningEffort 拼成稳定比较键。 */
function modelRouteKey(selection) {
  if (!selection || typeof selection !== 'object') return '';
  return String(selection.provider || '') + '\u0000' + String(selection.model || '');
}

/** 官方目录里找当前模型条目（找不到返回 null）。 */
function modelEntryOf(catalog, selection) {
  if (!catalog || !Array.isArray(catalog.groups) || !selection) return null;
  for (let i = 0; i < catalog.groups.length; i += 1) {
    const group = catalog.groups[i];
    if (!group || !Array.isArray(group.models)) continue;
    for (let j = 0; j < group.models.length; j += 1) {
      const model = group.models[j];
      if (model && group.id === selection.provider && model.id === selection.model) {
        return { group: group, model: model };
      }
    }
  }
  return null;
}

/** 模型显示名：优先目录里的 name（官方展示名），否则退回 id。 */
function modelDisplayName(selection) {
  if (!selection) return '模型未加载';
  const found = modelEntryOf(state.model.catalog, selection);
  return found && found.model && typeof found.model.name === 'string' && found.model.name !== ''
    ? found.model.name
    : String(selection.model || '未知模型');
}

/** 当前 selection 的显式档位；没显式就给官方 reasoning.defaultEffort。 */
function effectiveEffortOf(selection) {
  if (!selection) return '';
  const explicit = typeof selection.reasoningEffort === 'string' ? selection.reasoningEffort.trim() : '';
  if (explicit !== '') return explicit;
  const found = modelEntryOf(state.model.catalog, selection);
  return found && found.model && found.model.reasoning && typeof found.model.reasoning.defaultEffort === 'string'
    ? found.model.reasoning.defaultEffort
    : '';
}

/** 当前模型官方可选档位（空数组 = 该模型不支持思考档位）。 */
function effortsOfCurrent() {
  const found = modelEntryOf(state.model.catalog, state.model.current);
  return found && found.model && found.model.reasoning && Array.isArray(found.model.reasoning.efforts)
    ? found.model.reasoning.efforts
    : [];
}

/** 把权限 preset 值翻成人话（官方值: auto / danger-full-access / custom / 配置 key）。 */
function permissionLabelOf(value) {
  const preset = String(value || '');
  if (preset === 'auto') return '自动';
  if (preset === 'danger-full-access') return '完全权限';
  if (preset === 'custom') return '自定义';
  return preset === '' ? '由桌面端决定' : preset;
}

/** 画模型 chip：真实当前模型名 + reasoning effort 小标；写通道不可用时禁用。 */
function renderComposerModel() {
  const chip = $('#modelChip');
  if (!chip) return;
  const write = state.write || { available: false, reason: '写通道加载中…' };
  const current = state.model.current;
  chip.textContent = '';
  const name = document.createElement('span');
  name.className = 'model-name';
  name.textContent = state.model.loading && current === null
    ? '模型载入中…'
    : (current === null ? '模型信息不可用' : modelDisplayName(current));
  chip.appendChild(name);
  const shownEffort = effectiveEffortOf(current);
  if (shownEffort !== '') {
    const effort = document.createElement('b');
    effort.textContent = shownEffort;
    chip.appendChild(effort);
  }
  chip.insertAdjacentHTML('beforeend', '<svg class="i chev" aria-hidden="true"><use href="#i-chevd"></use></svg>');
  const disabled = write.available !== true || state.model.catalog === null || state.model.unavailable === true;
  chip.disabled = disabled;
  chip.setAttribute('aria-disabled', disabled ? 'true' : 'false');
  chip.title = disabled
    ? (write.available !== true ? '写通道不可用：' + write.reason : '模型目录不可用：' + (state.model.error || '宿主未返回模型列表'))
    : '切换大管家会话模型（只影响当前绑定会话）';
  if (current) {
    chip.setAttribute('data-provider', current.provider);
    chip.setAttribute('data-model', current.model);
  } else {
    chip.removeAttribute('data-provider');
    chip.removeAttribute('data-model');
  }
}

/** 画权限只读徽标：有官方 projections.permissions 就显示真实值，否则明确“由桌面端决定”。 */
function renderPermissionBadge() {
  const badge = $('#permBadge');
  const text = $('#permBadgeText');
  if (!badge || !text) return;
  const value = state.model.permission;
  text.textContent = permissionLabelOf(value);
  badge.title = value === ''
    ? '权限由桌面端决定：官方 permission-presets 没有「给已有会话切预设」的远程方法，本面板只读'
    : '当前会话权限：' + permissionLabelOf(value) + '（只读徽标；权限由桌面端/官方权限预设决定）';
}

/** 画模型菜单：provider 分组 + 选项 + 当前选中态（aria-selected）。 */
function renderModelMenu() {
  const menu = $('#modelMenu');
  if (!menu) return;
  menu.textContent = '';
  const catalog = state.model.catalog;
  if (!catalog || !Array.isArray(catalog.groups) || catalog.groups.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'model-menu-empty';
    empty.textContent = state.model.error || '没有可用模型';
    menu.appendChild(empty);
    return;
  }
  const currentKey = modelRouteKey(state.model.current);

  // 0.9.4：当前模型的「思考档位」段（官方 reasoning.efforts；空数组=不支持）
  // 0.9.6：档位提到菜单**最上方**。原来放在 27 个模型条目之后，真实面板里菜单只有
  //        340px 高、内部滚动，档位被推到滚动区之外（实测 y≈1675，视口才 780），
  //        主人点开只看到模型名，结论必然是「选不了思考档位」。档位是高频操作、
  //        换模型是低频操作，顺序反了。现在档位常驻可见，模型列表在下面滚动。
  const current = state.model.current;
  if (current) {
    const effortHeading = document.createElement('div');
    effortHeading.className = 'model-group-name';
    effortHeading.textContent = '思考档位 · ' + modelDisplayName(current);
    menu.appendChild(effortHeading);
    const efforts = effortsOfCurrent();
    if (efforts.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'model-effort-empty';
      empty.textContent = '该模型不支持思考档位';
      menu.appendChild(empty);
    } else {
      const shown = effectiveEffortOf(current);
      const list = document.createElement('div');
      list.className = 'model-effort-list';
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', '思考档位');
      efforts.forEach(function (effort) {
        if (!effort || typeof effort.id !== 'string' || effort.id === '') return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'model-effort-item';
        btn.setAttribute('role', 'option');
        btn.setAttribute('data-effort', effort.id);
        const selected = effort.id === shown;
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        if (selected) btn.classList.add('is-selected');
        const name = document.createElement('span');
        name.className = 'model-effort-name';
        name.textContent = String(effort.name || effort.id);
        btn.appendChild(name);
        if (typeof effort.description === 'string' && effort.description !== '') {
          const desc = document.createElement('span');
          desc.className = 'model-effort-desc';
          desc.textContent = effort.description;
          btn.appendChild(desc);
        }
        const check = document.createElement('span');
        check.className = 'model-check';
        check.textContent = selected ? '✓' : '';
        btn.appendChild(check);
        list.appendChild(btn);
      });
      menu.appendChild(list);
    }
    const effortSep = document.createElement('div');
    effortSep.className = 'model-menu-sep';
    menu.appendChild(effortSep);
  }

  catalog.groups.forEach(function (group) {
    if (!group || !Array.isArray(group.models) || group.models.length === 0) return;
    const heading = document.createElement('div');
    heading.className = 'model-group-name';
    heading.textContent = String(group.name || group.id || '');
    menu.appendChild(heading);
    group.models.forEach(function (model) {
      if (!model) return;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'model-item';
      item.setAttribute('role', 'option');
      item.setAttribute('data-provider', String(group.id || ''));
      item.setAttribute('data-model', String(model.id || ''));
      const effort = model.reasoning && typeof model.reasoning.defaultEffort === 'string' ? model.reasoning.defaultEffort : '';
      if (effort !== '') item.setAttribute('data-effort', effort);
      const selected = currentKey !== '' && modelRouteKey({ provider: group.id, model: model.id }) === currentKey;
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) item.classList.add('is-selected');
      const label = document.createElement('span');
      label.className = 'model-item-name';
      label.textContent = String(model.name || model.id || '');
      item.appendChild(label);
      const meta = document.createElement('span');
      meta.className = 'model-item-meta';
      if (model.badge && typeof model.badge.label === 'string') {
        const badgeText = document.createElement('span');
        badgeText.className = 'model-badge';
        badgeText.textContent = model.badge.label;
        meta.appendChild(badgeText);
      }
      const modelEfforts = model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning.efforts : [];
      if (modelEfforts.length === 0) {
        const noEffort = document.createElement('span');
        noEffort.className = 'model-eff';
        noEffort.textContent = '不支持档位';
        meta.appendChild(noEffort);
      } else if (effort !== '') {
        const effortText = document.createElement('span');
        effortText.className = 'model-eff';
        effortText.textContent = effort;
        meta.appendChild(effortText);
      }
      const check = document.createElement('span');
      check.className = 'model-check';
      check.textContent = selected ? '✓' : '';
      meta.appendChild(check);
      item.appendChild(meta);
      menu.appendChild(item);
    });
  });
}

function openModelMenu() {
  const menu = $('#modelMenu');
  const chip = $('#modelChip');
  if (!menu || !chip || chip.disabled) return;
  renderModelMenu();
  menu.hidden = false;
  state.model.open = true;
  chip.setAttribute('aria-expanded', 'true');
  // 0.9.6：优先聚焦当前档位；原来聚焦第一个模型条目会把滚动区拉下去，把档位顶出视野
  const preferred = menu.querySelector('.model-effort-item[aria-selected="true"]')
    || menu.querySelector('.model-effort-item')
    || menu.querySelector('.model-item');
  if (preferred) preferred.focus();
  menu.scrollTop = 0; /* 0.9.6：档位段必须第一眼可见 */
}

function closeModelMenu() {
  const menu = $('#modelMenu');
  const chip = $('#modelChip');
  if (menu) menu.hidden = true;
  state.model.open = false;
  if (chip) chip.setAttribute('aria-expanded', 'false');
}

/** 读官方模型目录 + 当前会话模型（Host 路由已按官方 API 归一化）。 */
async function loadModelCatalog() {
  state.model.loading = true;
  state.model.error = '';
  renderComposerModel();
  let result = null;
  try {
    const response = await fetch('api/butler/model-catalog', {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: timeoutSignal(8000)
    });
    if (response.status === 404 || response.status === 405) {
      result = { ok: false, unsupported: true, reason: '模型路由尚未加载（HTTP ' + response.status + '）：0.9.2 Host 需重启 DSH 后生效' };
    } else {
      let data = null;
      try { data = await response.json(); } catch (error) { data = null; }
      result = data && typeof data === 'object' ? data : { ok: false, reason: '模型路由返回非 JSON（HTTP ' + response.status + '）' };
    }
  } catch (error) {
    result = { ok: false, reason: '读取模型目录失败：' + shortReason(error) };
  } finally {
    state.model.loading = false;
  }
  if (result && result.ok === true && result.catalog && typeof result.catalog === 'object') {
    state.model.catalog = result.catalog;
    state.model.current = result.current && typeof result.current === 'object' ? result.current : null;
    state.model.currentSource = typeof result.currentSource === 'string' ? result.currentSource : '';
    state.model.permission = typeof result.permission === 'string' ? result.permission : '';
    state.model.unavailable = false;
    state.model.error = '';
  } else {
    state.model.catalog = null;
    state.model.current = null;
    state.model.permission = '';
    state.model.unavailable = true;
    state.model.error = String((result && result.reason) || '模型目录不可用');
  }
  renderComposerModel();
  renderPermissionBadge();
  if (state.model.open) renderModelMenu();
  return result;
}

/** 0.9.7：模型 / 思考档位一次点击直接生效（主人要求去掉二次确认弹窗）。 */
function applyModelSelection(provider, model, effort) {
  const write = writeChannelState();
  if (write.available !== true) { toast('写通道不可用：' + write.reason); return; }
  const selection = { provider: String(provider || ''), model: String(model || '') };
  const trimmed = typeof effort === 'string' ? effort.trim() : '';
  if (trimmed !== '') selection.reasoningEffort = trimmed;
  void sendSelectModel(selection);
}

/** 真正切换模型：POST api/butler/select-model（写 token + 绑定会话 + requestId 幂等）。 */
async function sendSelectModel(selection) {
  const write = writeChannelState();
  if (write.available !== true) { toast('写通道不可用：' + write.reason); return; }
  if (!selection || typeof selection !== 'object') { toast('没有待切换的模型'); return; }
  if (INJECTED_WRITE === null || typeof INJECTED_WRITE.token !== 'string' || INJECTED_WRITE.token === '') {
    toast('页面没有拿到写通道 token（需重启 DSH 后重新加载页面）');
    return;
  }
  const requestId = 'panel-model-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  const body = { sessionId: write.sessionId, provider: selection.provider, model: selection.model, requestId: requestId };
  if (selection.reasoningEffort) body.reasoningEffort = selection.reasoningEffort;
  let result = null;
  try {
    const response = await fetch('api/butler/select-model', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-butler-write-token': INJECTED_WRITE.token
      },
      body: JSON.stringify(body),
      signal: timeoutSignal(20000)
    });
    if (response.status === 404 || response.status === 405) {
      result = { ok: false, unsupported: true, reason: '模型切换路由尚未加载（HTTP ' + response.status + '）：0.9.2 Host 需重启 DSH 后生效' };
    } else {
      let data = null;
      try { data = await response.json(); } catch (error) { data = null; }
      result = data && typeof data === 'object' ? data : { ok: false, reason: '模型路由返回非 JSON（HTTP ' + response.status + '）' };
    }
  } catch (error) {
    result = { ok: false, reason: '切换请求失败：' + shortReason(error) };
  }
  if (result && result.ok === true) {
    const selected = result.selected && typeof result.selected === 'object' ? result.selected : selection;
    state.model.current = selected;
    state.model.currentSource = 'selected';
    renderComposerModel();
    renderModelMenu();
    toast('已切换：' + modelDisplayName(selected) + (selected.reasoningEffort ? ' · 档位 ' + selected.reasoningEffort : ''));
    loadModelCatalog();
    loadDialog();
  } else {
    toast((result && result.unsupported === true ? '模型路由未加载：' : '切换失败：') + String((result && result.reason) || '原因未给出').slice(0, 100));
  }
}

/** 绑定 composer 模型交互：chip 打开菜单、菜单选项、Esc/外点关闭。 */
function initComposerModel() {
  const chip = $('#modelChip');
  const menu = $('#modelMenu');
  if (chip) {
    chip.addEventListener('click', function (event) {
      event.preventDefault();
      if (state.model.open) closeModelMenu();
      else openModelMenu();
    });
  }
  if (menu) {
    menu.addEventListener('click', function (event) {
      const effortItem = event.target.closest ? event.target.closest('.model-effort-item') : null;
      if (effortItem) {
        event.preventDefault();
        const current = state.model.current;
        if (!current) return;
        const effort = effortItem.getAttribute('data-effort') || '';
        closeModelMenu();
        applyModelSelection(current.provider, current.model, effort);
        return;
      }
      const item = event.target.closest ? event.target.closest('.model-item') : null;
      if (!item) return;
      event.preventDefault();
      const provider = item.getAttribute('data-provider') || '';
      const model = item.getAttribute('data-model') || '';
      const effort = item.getAttribute('data-effort') || '';
      closeModelMenu();
      applyModelSelection(provider, model, effort);
    });
  }
  document.addEventListener('click', function (event) {
    if (!state.model.open) return;
    const inside = (chip && chip.contains(event.target)) || (menu && menu.contains(event.target));
    if (!inside) closeModelMenu();
  });
  loadModelCatalog();
}
