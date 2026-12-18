/* =====================================================================
 * 0.7.0：中栏真实对话（M1）与会话选择器（选项来自 M0）
 * ===================================================================== */
function renderSessionPicker() {
  const pick = $('#sessionPick');
  if (!pick) return;
  const butler = state.butler;
  const want = state.dialog.target || '';
  if (butler.kind !== 'real') {
    const sig = 'missing:' + butler.kind;
    if (pick.getAttribute('data-sig') !== sig) {
      pick.innerHTML = '<option value="">自动（会话清单不可用）</option>';
      pick.setAttribute('data-sig', sig);
    }
    pick.value = want;
    return;
  }
  const nodes = (Array.isArray(butler.data.nodes) ? butler.data.nodes : []).filter(function (node) {
    return node && typeof node.id === 'string' && node.readonly !== true;
  });
  const sig = nodes.map(function (node) { return node.id + ':' + node.statusText + ':' + node.tier; }).join('|');
  if (pick.getAttribute('data-sig') !== sig) {
    const groups = { 1: [], 2: [], 3: [] };
    nodes.forEach(function (node) {
      const tier = node.tier >= 3 ? 3 : (node.tier >= 1 ? node.tier : 1);
      groups[tier].push(node);
    });
    const optionsOf = function (list) {
      return list.map(function (node) {
        return '<option value="' + esc(node.id) + '">T' + node.tier + ' · ' + esc(node.title || node.id) +
          ' · ' + esc(node.statusText || '') + '</option>';
      }).join('');
    };
    let markup = '<option value="">自动（配置 / 最近根会话）</option>';
    [1, 2, 3].forEach(function (tier) {
      if (groups[tier].length === 0) return;
      markup += '<optgroup label="T' + tier + (tier === 3 ? '+' : '') + ' 会话">' + optionsOf(groups[tier]) + '</optgroup>';
    });
    pick.innerHTML = markup;
    pick.setAttribute('data-sig', sig);
  }
  pick.value = want;
  // 1.2.0：官方视图可能显示清单外的会话（例如刚在官方页新建的）：如实标出来，
  // 不冒充成清单里的项，也不把选择器空着。
  if (want !== '' && pick.value !== want) {
    const exists = Array.prototype.some.call(pick.options, function (option) { return option.value === want; });
    if (!exists) {
      const extra = document.createElement('option');
      extra.value = want;
      extra.textContent = '官方窗口当前会话 · ' + want.replace(/^session-/, '').slice(0, 8);
      pick.appendChild(extra);
    }
    pick.value = want;
  }
}

function renderButler() {
  renderSessionPicker();
  renderTiers();
  renderDialogHeader();
  // api/butler/sessions 回来的绑定会话可能晚于官方 iframe 就绪 → 这里再试一次自动对齐。
  if (state.official && state.official.mode === 'live') officialAlignMaybe();
}

function bindingOf() {
  return state.butler.kind === 'real' && state.butler.data && state.butler.data.binding
    ? state.butler.data.binding
    : null;
}

/**
 * 0.8.0：专属会话的显示名。配置了 `butler.agentPreset` 时在名字后标「领导预设」，
 * 方便一眼区分「这个会话只有领导工具、不会自己执行」。
 */
function butlerLabelOf(binding) {
  const fallback = INJECTED_WRITE && typeof INJECTED_WRITE.label === 'string' && INJECTED_WRITE.label !== ''
    ? INJECTED_WRITE.label
    : '大管家 · 常驻';
  const base = binding && typeof binding.label === 'string' && binding.label !== '' ? binding.label : fallback;
  const preset = binding && typeof binding.agentPreset === 'string' ? binding.agentPreset.trim() : '';
  return preset === '' ? base : base + ' · 领导预设';
}

/**
 * 0.8.0：写通道是否可用（唯一真相）。
 *
 * 可用 = M0 已加载 + 绑定的是 config 固定的专属会话 + 当前查看的就是它 +
 * 页面拿到注入配置 + allowWrite=true + token 非空。任何一条不满足都给原因，
 * 输入框保持禁用——写通道永远不「猜」目标。
 */
function writeChannelState() {
  const injected = INJECTED_WRITE && typeof INJECTED_WRITE === 'object' ? INJECTED_WRITE : null;
  const binding = bindingOf();
  const butler = state.butler;
  if (butler.kind !== 'real') {
    let reason;
    if (butler.kind === 'missing') {
      reason = /404/.test(butler.reason || '')
        ? '桌面端会话服务未连接（HTTP 404）'
        : '会话清单不可用：' + shortReason(butler.reason || '原因未给出');
    } else {
      reason = '会话清单载入中…';
    }
    return { available: false, reason: reason, sessionId: '' };
  }
  if (!binding || binding.available !== true) {
    return {
      available: false,
      reason: '专属会话未绑定：' + String((binding && binding.reason) || '会话清单没有给出绑定'),
      sessionId: binding && typeof binding.sessionId === 'string' ? binding.sessionId : ''
    };
  }
  if (binding.resolvedBy !== 'config') {
    return {
      available: false,
      reason: '当前是自动绑定（最近根会话），不是配置里的专属会话；写通道只对 config.butler.sessionId 生效',
      sessionId: binding.sessionId || ''
    };
  }
  if (state.dialog.target && state.dialog.target !== binding.sessionId) {
    return { available: false, reason: '当前查看的是其它会话（只读）：切回专属会话才能发送', sessionId: binding.sessionId || '' };
  }
  if (injected === null) {
    return { available: false, reason: '请通过桌面端打开已启用写入的专属会话', sessionId: binding.sessionId || '' };
  }
  if (injected.allowWrite !== true) {
    return { available: false, reason: '写通道已关闭（config.butler.allowWrite=false）：输入框保持禁用', sessionId: binding.sessionId || '' };
  }
  if (typeof injected.token !== 'string' || injected.token === '') {
    return { available: false, reason: '页面没有拿到写通道 token（需重启 DSH 后重新加载页面）', sessionId: binding.sessionId || '' };
  }
  return { available: true, reason: '', sessionId: binding.sessionId || '' };
}

/** 刷新 composer 与绑定条上的写状态（禁用/启用 + 人话原因）。 */
function renderWriteChannel() {
  const write = writeChannelState();
  state.write = { available: write.available === true, reason: write.reason, sessionId: write.sessionId || '', sending: state.write.sending === true };
  const prompt = $('#prompt');
  const send = $('#sendBtn');
  const ro = $('#composerRo');
  const roTag = $('#composerRoTag');
  const label = butlerLabelOf(bindingOf());
  if (prompt) {
    prompt.disabled = write.available !== true;
    prompt.placeholder = write.available === true
      ? '发给「' + label + '」：Enter 发送，Shift+Enter 换行（发送前二次确认）'
      : '只读 · ' + write.reason;
    prompt.title = write.available === true
      ? '只发给配置里的专属大管家会话；每次发送都会二次确认（会真跑模型、写对话历史）；附件本批不支持。'
      : '写通道不可用：' + write.reason;
    prompt.setAttribute('aria-label', write.available === true ? '输入消息（M2 只对专属会话）' : '输入消息（写通道不可用）');
  }
  if (send) {
    send.disabled = write.available !== true;
    send.setAttribute('aria-disabled', write.available === true ? 'false' : 'true');
    send.title = write.available === true ? '发送给专属大管家会话（每次都会二次确认）' : '写通道不可用：' + write.reason;
    send.setAttribute('aria-label', write.available === true ? '发送（会二次确认）' : '发送（写通道不可用）');
  }
  if (roTag) roTag.textContent = write.available === true ? '写入' : '只读';
  if (ro) {
    // 长说明不再常驻占一行：短标签留在行内，全文进 title（信息不丢，只是不占位）。
    ro.textContent = write.available === true ? '写通道已开' : String(write.reason || '');
    ro.title = write.available === true
      ? '写通道已开：只发给配置里的专属大管家会话；每次发送都会二次确认（会真跑模型、写对话历史）。附件本批不支持。'
      : String(write.reason || '写通道不可用');
  }
  setDatasetFlag('write', write.available === true ? 'on' : 'off');
  if (typeof renderComposerModel === 'function' && state.model) renderComposerModel();
  if (typeof renderPermissionBadge === 'function' && state.model) renderPermissionBadge();
  return write;
}

/** 顶部绑定条：专属会话标签 / 绑定会话标题 / 真实状态点 / 写通道开关 / 重建入口。 */
function renderDialogHeader() {
  const dialog = state.dialog;
  const binding = bindingOf();
  const title = $('#sessTitle');
  const stateText = $('#dlgStateText');
  const dot = $('#dlgDot');
  const ro = $('#dlgRoTag');
  const writeTag = $('#dlgWriteTag');
  const pinned = $('#bindPinned');
  const rebuild = $('#rebuildBtn');
  const note = $('#bindNote');
  const mode = $('#bindMode');
  const write = renderWriteChannel();
  const live = dialog.kind === 'real' && dialog.data ? dialog.data : null;
  if (title) {
    // 0.8.0：标题仍显示真实会话标题（可能是自动生成的）；左侧 pin 标签固定写
    // 「大管家 · 常驻」，让人一眼看到写通道绑定的是哪个会话。
    title.textContent = live ? String(live.title || '真实会话') : '大管家 · 主控台';
  }
  let status = '载入中…';
  let cls = 'idle';
  if (live) {
    const sessionState = live.state && typeof live.state === 'object' ? live.state : null;
    if (sessionState) {
      status = sessionState.statusText || TIER_STATUS[sessionState.status] || '空闲';
      cls = DIALOG_DOT[sessionState.status] || 'idle';
    } else {
      status = '状态未知';
      cls = 'idle';
    }
    if (live.stateKnown === false && sessionState) status = status + '（状态未核实）';
  } else if (dialog.kind === 'unavailable') {
    status = '对话不可用';
    cls = 'blocked';
  } else if (dialog.kind === 'missing') {
    status = '对话不可用';
    cls = 'blocked';
  }
  if (stateText) stateText.textContent = status;
  if (dot) dot.className = 'dot ' + cls;
  const configPinned = !!(binding && binding.resolvedBy === 'config');
  if (pinned) {
    pinned.hidden = !configPinned;
    if (configPinned) pinned.textContent = butlerLabelOf(binding);
  }
  if (ro) ro.hidden = !live || write.available === true;
  if (writeTag) writeTag.hidden = write.available !== true;
  // 专属会话丢了：显示「大管家会话不存在（原因）」+ 重建按钮；还没建时显示「创建专属会话」。
  // 两种情况都绝不静默回退到别的会话绑定。
  const missingPinned = !!(binding && configPinned && binding.available === false);
  const needCreate = !!(missingPinned && binding && !binding.sessionId);
  if (rebuild) {
    rebuild.hidden = !missingPinned;
    rebuild.textContent = needCreate ? '创建专属会话' : '重建专属会话';
    rebuild.title = needCreate
      ? '按 config.butler.agentPreset（' + String(binding && binding.agentPreset || '未配置') + '）创建专属大管家会话'
      : '配置指向的专属会话不存在：按同一预设重建并写回配置';
  }
  if (note) {
    if (missingPinned && needCreate) {
      note.hidden = false;
      note.className = 'bind-note';
      note.textContent = '专属会话尚未创建：' + String(binding.reason || '原因未给出') +
        (binding.agentPreset ? '（预设：' + String(binding.agentPreset) + '）' : '');
    } else if (missingPinned) {
      note.hidden = false;
      note.className = 'bind-note bad';
      note.textContent = '大管家会话不存在：' + String(binding.reason || '会话清单没有给出原因');
    } else if (!configPinned && state.butler.kind === 'real') {
      // 0.9.5：自动绑定这条不再常驻占一行 —— 绑定方式已由 #bindMode / 写通道原因说明，
      // 全文进绑定条的 title（信息不丢，只是不占垂直位）。真异常（会话不存在/未创建）仍常驻。
      note.hidden = true;
      note.className = 'bind-note';
      note.textContent = '当前是自动绑定：写通道只对配置里的专属大管家会话生效；切回专属会话或先创建专属会话。';
      const bar = $('#page-butler') && document.querySelector('.bind-bar');
      if (bar) bar.title = '当前是自动绑定：写通道只对配置里的专属大管家会话生效；切回专属会话或先创建专属会话。';
    } else {
      note.hidden = true;
      note.textContent = '';
    }
  }
  if (mode) {
    if (state.dialog.target && binding && state.dialog.target !== binding.sessionId) {
      mode.textContent = '手动选择 · 只读';
    } else if (state.dialog.target) {
      mode.textContent = '手动选择';
    } else if (configPinned && binding.available === true) {
      mode.textContent = '配置固定 · 专属会话';
    } else if (configPinned && binding.available === false) {
      mode.textContent = '配置固定 · 会话不存在';
    } else if (binding && binding.available === true) {
      mode.textContent = '自动 · 最近根会话';
    } else if (binding && binding.available === false) {
      mode.textContent = '未绑定';
    } else if (state.butler.kind === 'missing') {
      mode.textContent = '未绑定';
    } else if (state.butler.kind === 'loading') {
      mode.textContent = '绑定解析中…';
    } else {
      mode.textContent = '未绑定';
    }
    if (binding && binding.available === false && binding.reason) mode.title = binding.reason;
    else mode.removeAttribute('title');
  }
  // 0.9.0：实时/轮询/离线徽标跟随当前 dialog + stream 状态（页面隐藏时由 streamBadge 统一处理可见性）。
  streamBadge((state.dialog.stream && state.dialog.stream.kind) || 'off');
  // 1.3.0：真会话桥——工具条「打开官方会话」+ 绑定条「置顶」/放置状态。
  // binding.pinned 来自 Host 只读 Workspace 快照（placementAvailable=false 时显示未知，
  // 不猜）；按钮只在配置固定且会话存在时可用，失败只影响本行提示。
  const openBtn = $('#openOfficialBtn');
  const canOpen = !!(binding && binding.available === true && typeof binding.sessionId === 'string' && binding.sessionId !== '');
  if (openBtn) {
    openBtn.disabled = !canOpen;
    openBtn.title = canOpen
      ? '打开官方会话：切到「' + String(binding.title || binding.sessionId).slice(0, 40) + '」的官方原生对话界面（与侧栏点会话同一入口）'
      : '没有可打开的专属会话：先创建/重建专属会话，或等绑定载入';
  }
  const placeTag = $('#placeTag');
  const pinBtn = $('#pinBtn');
  const configBound = !!(binding && binding.resolvedBy === 'config' && binding.available === true);
  if (placeTag) {
    if (!configBound) {
      placeTag.hidden = true;
    } else {
      placeTag.hidden = false;
      if (typeof binding.pinned === 'boolean') {
        const where = binding.inWorkspace === true
          ? (typeof binding.workspaceTitle === 'string' && binding.workspaceTitle !== '' ? binding.workspaceTitle : '工作区')
          : '未分组';
        placeTag.textContent = where + (binding.pinned ? ' · 已置顶' : ' · 未置顶');
        placeTag.title = '放置状态来自宿主 Workspace 只读快照；置顶 = 官方 pin（与侧栏右键「置顶会话」同一机制，不移动工作区分组）';
      } else {
        placeTag.textContent = '置顶状态未知';
        placeTag.title = '宿主没有提供 pinnedSessionIds（Workspace 服务未就绪/未挂载）：不猜测，面板其它功能照常';
      }
    }
  }
  if (pinBtn) {
    pinBtn.hidden = !(configBound && binding.pinned === false && binding.placementAvailable === true);
    pinBtn.disabled = pinBusy;
  }
}

function fmtClock(value) {
  if (!value) return '';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** 一条工具调用 → 紧凑可折叠卡（工具名 + 一两行参数/结果摘要）。 */
function toolCardHtml(tool) {
  const row = tool && typeof tool === 'object' ? tool : {};
  const result = row.result && typeof row.result === 'object' ? row.result : null;
  const isError = result !== null && result.isError === true;
  const stateText = result ? (isError ? '失败' : '完成') : '无结果';
  const args = typeof row.args === 'string' ? row.args : '';
  const rows = [];
  rows.push('<div class="trow"><span class="tk">参数</span><span class="tv">' + esc(args || '—') + '</span></div>');
  rows.push('<div class="trow"><span class="tk">结果</span><span class="tv">' +
    esc(result ? (result.summary || (isError ? '工具报错（无摘要）' : '完成（无摘要）')) : '未返回结果（可能在下一页）') + '</span></div>');
  if (result && typeof result.code === 'string' && result.code !== '') {
    rows.push('<div class="trow"><span class="tk">错误码</span><span class="tv mono">' + esc(result.code) + '</span></div>');
  }
  return '<details class="tcard' + (isError ? ' err' : '') + '">' +
    '<summary><svg class="i chev" aria-hidden="true"><use href="#i-chev"></use></svg>' +
    '<span class="tname">' + esc(row.name || 'tool') + '</span>' +
    '<span class="targs">' + esc(args || '（无参数）') + '</span>' +
    '<span class="tstat">' + stateText + '</span></summary>' +
    '<div class="tbody">' + rows.join('') + '</div></details>';
}
function toolsHtml(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return '';
  return '<div class="tools">' + tools.map(toolCardHtml).join('') + '</div>';
}

/* ---------- 0.9.0：系统注入折叠（host 给了字段就用，没给就客户端兜底） ---------- */
function clientInjectionLabel(source, form) {
  const kind = typeof source === 'string' ? source : '';
  if (kind === 'agent-instructions') return '指令文件';
  if (kind === 'skill-invocation') return '技能注入';
  if (kind === 'session-reference') return '跨会话召回';
  if (kind === 'time-context') return '时间上下文';
  if (kind.indexOf('plugin:') === 0) {
    if (kind.indexOf('openviking-memory') !== -1) {
      if (form === 'recall') return '记忆召回';
      if (form === 'session-history') return '会话历史指针';
      if (form === 'instructions') return '记忆画像';
      return '记忆注入';
    }
    return '插件注入';
  }
  return '系统注入';
}
function sliceCodePoints(value, max) {
  const points = Array.from(String(value));
  return points.length > max ? points.slice(0, max).join('') : String(value);
}
function clientInjectionSummary(text) {
  const source = typeof text === 'string' ? text : '';
  const chars = Array.from(source).length;
  const lines = source.split(/\r?\n/).length;
  const meaningful = source.split(/\r?\n/).filter(function (line) {
    return !/^\s*<\/?(?:openviking-context|system-reminder|available-memories|user-profile)\b[^>]*>\s*$/i.test(line);
  });
  let headline = '';
  for (let i = 0; i < meaningful.length; i += 1) {
    const trimmed = meaningful[i].trim();
    if (trimmed === '') continue;
    const plain = trimmed.replace(/^[#>*\-+]\s*/, '').replace(/\s+/g, ' ').trim();
    if (plain !== '') { headline = plain; break; }
  }
  return {
    headline: headline,
    lines: lines,
    chars: chars,
    summary: headline !== '' ? sliceCodePoints(headline, NOTICE_SUMMARY_MAX) : lines + ' 行 · ' + chars + ' 字符'
  };
}
/** host 字段优先；缺字段（旧 Host / 测试 fixture）就客户端兜底，保证不重启也能先折叠。 */
function noticeView(row) {
  const source = typeof row.source === 'string' ? row.source : '';
  const form = typeof row.form === 'string' ? row.form : '';
  const fallback = clientInjectionSummary(row.text);
  return {
    label: typeof row.sourceLabel === 'string' && row.sourceLabel !== '' ? row.sourceLabel : clientInjectionLabel(source, form),
    source: source !== '' ? source : 'injected',
    form: form,
    summary: typeof row.summary === 'string' && row.summary !== '' ? row.summary : fallback.summary,
    lines: Number.isFinite(row.lines) ? row.lines : fallback.lines,
    chars: Number.isFinite(row.chars) ? row.chars : fallback.chars
  };
}
function fmtBytes(value) {
  const n = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (n < 1024) return n + ' 字符';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

/** 一条真实消息 → DSH 风格 HTML；所有外部文本过 esc()。 */
function dialogMessageHtml(message) {
  const row = message && typeof message === 'object' ? message : {};
  const time = fmtClock(row.time);
  const text = typeof row.text === 'string' ? row.text : '';
  if (row.role === 'user') {
    return '<article class="msg user"><div class="msg-meta"><span class="who">你</span><span class="t">' +
      esc(time) + '</span></div><div class="body dlg-text">' + esc(text) + '</div></article>';
  }
  if (row.role === 'notice') {
    const view = noticeView(row);
    const truncated = text.length > NOTICE_TEXT_MAX;
    const shown = truncated ? text.slice(0, NOTICE_TEXT_MAX) : text;
    const meta = [view.lines + ' 行', fmtBytes(view.chars)].filter(Boolean).join(' · ');
    return '<article class="msg notice"><details class="ctx-row" data-source="' + esc(view.source) + '"' +
      (view.form !== '' ? ' data-form="' + esc(view.form) + '"' : '') + '>' +
      '<summary class="ctx-head" title="' + esc((fmtClock(row.time) || '') + ' · ' + view.summary) + '">' +
      '<svg class="i ctx-chev" aria-hidden="true"><use href="#i-chev"></use></svg>' +
      '<span class="ctx-title">' + esc(view.label) + '</span>' +
      '<span class="ctx-sep" aria-hidden="true"></span>' +
      '<span class="ctx-source">' + esc(view.source) + '</span>' +
      '<span class="ctx-summary">' + esc(view.summary) + '</span>' +
      '<span class="ctx-meta">' + esc(meta) + '</span></summary>' +
      '<div class="ctx-body">' + esc(shown) +
      (truncated ? '<span class="ctx-trunc-note">… 已截断，共 ' + view.chars + ' 字符</span>' : '') +
      '</div></details></article>';
  }
  if (row.role === 'tool') {
    return '<article class="msg bot">' + toolsHtml(row.tools) + '</article>';
  }
  if (row.role === 'assistant') {
    let html = '<article class="msg bot">';
    if (typeof row.thinking === 'string' && row.thinking !== '') {
      html += '<details class="think"><summary><svg class="i" aria-hidden="true"><use href="#i-brain"></use></svg>' +
        '<span>思考</span></summary><div class="think-body dlg-text">' + esc(row.thinking) + '</div></details>';
    }
    if (text !== '') html += '<div class="md">' + mdLite(text) + '</div>';
    if (!text && !row.tools) html += '<div class="md"><p class="muted">（这一步没有可见文本）</p></div>';
    if (row.interrupted === true) html += '<div class="msg-meta"><span class="dlg-tag">已中断</span></div>';
    html += toolsHtml(row.tools);
    html += '</article>';
    return html;
  }
  return '';
}

/** 0.9.0：流式 live 气泡（只做展示；end.committed 后由 durable 接替）。 */
function liveBubbleInnerHtml() {
  const live = state.dialog.live;
  if (!live) return '';
  const text = typeof live.text === 'string' ? live.text : '';
  const thinking = typeof live.thinking === 'string' ? live.thinking : '';
  const stepText = live.turn !== null && live.turn !== undefined
    ? 'turn ' + live.turn + (live.step !== null && live.step !== undefined ? ' · step ' + live.step : '')
    : '';
  let html = '<div class="live-head"><i class="live-dot" aria-hidden="true"></i><span>正在生成…</span>' +
    (stepText !== '' ? '<span class="t">' + esc(stepText) + '</span>' : '') + '</div>';
  if (thinking !== '') {
    html += '<details class="think"><summary><svg class="i" aria-hidden="true"><use href="#i-brain"></use></svg>' +
      '<span>思考（流式）</span></summary><div class="think-body dlg-text">' + esc(thinking) + '</div></details>';
  }
  if (text !== '') {
    html += '<div class="md live-md">' + mdLite(text) + '<p class="muted live-cursor">▌</p></div>';
  } else if (thinking === '') {
    html += '<div class="md"><p class="muted live-cursor">（等待首个 token…）</p></div>';
  }
  return html;
}
function liveBubbleHtml() {
  const inner = liveBubbleInnerHtml();
  if (inner === '') return '';
  const live = state.dialog.live || {};
  return '<article class="msg bot live-row" data-live-attempt="' + esc(live.attemptId || '') + '">' + inner + '</article>';
}
