/* =====================================================================
 * 0.8.0 M2：写通道（只发专属大管家会话；每次发送二次确认）
 *
 * 三条铁律：
 *   1. 目标只能是 M0 binding 里 resolvedBy=config 的专属会话（writeChannelState 判定）；
 *   2. 每次发送都弹确认框（没有「不再提醒」）；
 *   3. 回执只反映真实响应（401/403/404/405/409/429/5xx 各有可读原因），不伪造成功。
 * ===================================================================== */

/** 打开二次确认框：展示目标 + 原文全文 + 会花钱/写历史的警告。 */
function openSayConfirm() {
  state.confirm = { kind: 'say' };
  const title = $('#confirmTitle');
  if (title) title.textContent = '确认发送给专属大管家会话？';
  const okButton = $('#confirmSend');
  if (okButton) { okButton.textContent = '确认发送'; okButton.disabled = false; }
  const write = writeChannelState();
  if (write.available !== true) {
    toast('写通道不可用：' + write.reason);
    return;
  }
  const prompt = $('#prompt');
  const text = prompt && typeof prompt.value === 'string' ? prompt.value.trim() : '';
  if (text === '') { toast('消息内容不能为空'); return; }
  if (Array.from(text).length > 4000) { toast('消息超过 4000 字符上限，请删短后再发'); return; }
  const label = butlerLabelOf(bindingOf());
  const target = $('#confirmTarget');
  if (target) target.textContent = '目标：' + label + '（会话 ' + String(write.sessionId || '—').slice(0, 18) + '…）';
  const preview = $('#confirmPreview');
  if (preview) preview.textContent = text;
  const mask = $('#confirmMask');
  if (mask) {
    mask.hidden = false;
    const ok = $('#confirmSend');
    if (ok) ok.focus();
  }
}

/** 关闭二次确认框（取消 / Esc / 点遮罩）。 */
function closeSayConfirm() {
  const mask = $('#confirmMask');
  if (mask) mask.hidden = true;
}

/** 把写通道的失败响应翻译成页面能直接读的结果对象。 */
function sayResultFromResponse(response, data) {
  if (data && typeof data === 'object') {
    if (data.ok === true) return data;
    return { ok: false, code: data.code || ('http-' + response.status), reason: data.reason || ('宿主拒绝（HTTP ' + response.status + '）'), retryable: data.retryable === true };
  }
  return { ok: false, code: 'http-' + response.status, reason: '写通道返回了非 JSON 响应（HTTP ' + response.status + '）' };
}

/** 真正发送：POST api/butler/say，带注入 token；回执用真实响应。 */
async function sendButlerSay() {
  closeSayConfirm();
  const write = writeChannelState();
  if (write.available !== true) { toast('写通道不可用：' + write.reason); return; }
  const prompt = $('#prompt');
  const text = prompt && typeof prompt.value === 'string' ? prompt.value.trim() : '';
  if (text === '') { toast('消息内容不能为空'); return; }
  state.write.sending = true;
  const requestId = 'panel-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  const receipt = addReceipt('butler-say', 'pending', '发送中…（' + text.slice(0, 24) + (text.length > 24 ? '…' : '') + '）');
  let result;
  try {
    const response = await fetch('api/butler/say', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-butler-write-token': INJECTED_WRITE.token
      },
      body: JSON.stringify({ sessionId: write.sessionId, content: text, requestId: requestId }),
      signal: timeoutSignal(SAY_TIMEOUT_MS)
    });
    if (response.status === 404 || response.status === 405) {
      result = { ok: false, unsupported: true, code: 'say-route-missing', reason: '写通道路由尚未加载（HTTP ' + response.status + '）：0.8.0 Host 需重启 DSH 后生效' };
    } else {
      let data = null;
      try { data = await response.json(); } catch (error) { data = null; }
      result = sayResultFromResponse(response, data);
    }
  } catch (error) {
    result = { ok: false, code: 'say-unreachable', reason: '写通道请求失败：' + shortReason(error) };
  } finally {
    state.write.sending = false;
  }
  if (result.ok === true) {
    updateReceipt(receipt, { ok: true, detail: '已发送，等待大管家回复（requestId ' + String(result.requestId || requestId).slice(0, 24) + '）' });
    if (prompt) prompt.value = '';
    renderWriteChannel();
    toast('已发送，等待大管家回复');
    loadDialog();
  } else {
    updateReceipt(receipt, result);
    toast((result.unsupported === true ? '写通道未加载：' : '发送失败：') + String(result.reason || '原因未给出').slice(0, 80));
  }
}

/** 专属会话不存在时重建：POST api/butler/session（备份 + 写回配置由 Host 做）。 */
async function rebuildButlerSession() {
  const button = $('#rebuildBtn');
  if (INJECTED_WRITE === null || typeof INJECTED_WRITE.token !== 'string' || INJECTED_WRITE.token === '') {
    setBindNote('页面没有拿到写通道 token（需重启 DSH 后重新加载页面）', true);
    return;
  }
  const binding = bindingOf();
  const action = binding && typeof binding.sessionId === 'string' && binding.sessionId !== '' ? 'rebuild' : 'ensure';
  if (button) button.disabled = true;
  setBindNote(action === 'rebuild' ? '正在重建专属会话…' : '正在创建专属会话…', false);
  let result;
  try {
    const response = await fetch('api/butler/session', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-butler-write-token': INJECTED_WRITE.token },
      body: JSON.stringify({ action: action }),
      signal: timeoutSignal(SESSION_ACTION_TIMEOUT_MS)
    });
    if (response.status === 404 || response.status === 405) {
      result = { ok: false, unsupported: true, reason: '会话路由尚未加载（HTTP ' + response.status + '）：0.8.0 Host 需重启 DSH 后生效' };
    } else {
      let data = null;
      try { data = await response.json(); } catch (error) { data = null; }
      result = data && typeof data === 'object' ? data : { ok: false, reason: '会话路由返回非 JSON（HTTP ' + response.status + '）' };
    }
  } catch (error) {
    result = { ok: false, reason: '请求失败：' + shortReason(error) };
  } finally {
    if (button) button.disabled = false;
  }
  if (result.ok === true) {
    const persisted = result.persisted === true;
    setBindNote('已创建专属会话 ' + String(result.sessionId || '').slice(0, 8) + '…' +
      (persisted ? ' 并写回配置' : '（未写回配置：' + String((result.config && result.config.reason) || '原因未给出') + '）'), !persisted);
    toast('专属会话已创建：' + String(result.sessionId || '').slice(0, 8) + '…');
    loadButler();
    loadDialog();
  } else {
    setBindNote((result.unsupported === true ? '未加载：' : '创建失败：') + String(result.reason || '原因未给出'), true);
  }
}

/** 绑定条下方的提示文字（重建/失败回执都写这里）。 */
function setBindNote(text, bad) {
  const note = $('#bindNote');
  if (!note) return;
  note.hidden = false;
  note.className = 'bind-note' + (bad ? ' bad' : '');
  note.textContent = String(text || '');
}
