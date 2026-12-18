/* =====================================================================
 * 1.3.0：真会话一键直达 / 置顶 / 首次 ensure
 *
 * 页面 iframe 拿不到 DSH client 服务，所以这里只发「动作 id + sessionId」，
 * 由 lib/client.js 在主框架里调官方 uiWorkspace.openSession / pinSession
 * （与侧栏点会话/右键置顶是同一个官方入口）。两条路都有超时兜底：
 * 超时/失败写绑定条 + toast，绝不静默，也不影响面板其它功能。
 * ===================================================================== */
const OPEN_SESSION_TIMEOUT_MS = 8000;
const PIN_SESSION_TIMEOUT_MS = 8000;
/** 决策④：首次自动 ensure 只尝试一次（失败后不再自动重试，留给用户手动重建）。 */
let autoEnsureAttempted = false;
let pinBusy = false;

/** 当前绑定里可操作的真实会话 id；不可用时返回空串。 */
function bindableSessionId() {
  const binding = bindingOf();
  return binding && binding.available === true && typeof binding.sessionId === 'string' ? binding.sessionId : '';
}

/** 工具条「打开官方会话」：切 shell 主区到该会话；失败给可读原因。 */
async function openButlerSession() {
  const sessionId = bindableSessionId();
  if (sessionId === '') {
    setBindNote('还没有可打开的专属会话：先创建/重建专属会话', true);
    toast('没有可打开的专属会话');
    return;
  }
  const button = $('#openOfficialBtn');
  if (button) button.disabled = true;
  let result;
  try {
    result = await callClient('open-session', { sessionId: sessionId }, OPEN_SESSION_TIMEOUT_MS);
  } catch (error) {
    result = { ok: false, reason: '动作异常：' + shortReason(error) };
  } finally {
    if (button) button.disabled = false;
    renderDialogHeader();
  }
  if (result && result.ok === true) {
    const binding = bindingOf();
    setBindNote('已切到官方会话：' + String((binding && binding.title) || sessionId), false);
    toast('已打开官方会话');
  } else {
    const reason = String((result && result.reason) || '原因未给出').slice(0, 120);
    setBindNote((result && result.unsupported === true ? '官方会话入口未加载：' : '打开官方会话失败：') + reason, true);
    toast('打开官方会话失败：' + reason.slice(0, 60));
  }
}

/** 绑定条「置顶」：官方 pin（等同侧栏右键置顶）；失败只提示，不影响其它功能。 */
async function pinButlerSession() {
  const sessionId = bindableSessionId();
  if (sessionId === '' || pinBusy) return;
  pinBusy = true;
  renderDialogHeader();
  let result;
  try {
    result = await callClient('pin-session', { sessionId: sessionId }, PIN_SESSION_TIMEOUT_MS);
  } catch (error) {
    result = { ok: false, reason: '动作异常：' + shortReason(error) };
  } finally {
    pinBusy = false;
  }
  if (result && result.ok === true) {
    setBindNote('已置顶（官方 pin）：该会话排在侧栏所属组最前', false);
    toast('已置顶到侧栏');
    loadButler();
  } else {
    const reason = String((result && result.reason) || '原因未给出').slice(0, 120);
    setBindNote((result && result.unsupported === true ? '置顶入口未加载：' : '置顶失败：') + reason, true);
    toast('置顶失败：' + reason.slice(0, 60));
    renderDialogHeader();
  }
}

/**
 * 决策④：只在「配置固定 + sessionId 为空（从未创建过）」时自动 ensure 一次。
 * 会话丢失/归档（id 非空但不可见）绝不自动重建——仍交给用户点「重建专属会话」。
 */
function maybeAutoEnsure() {
  if (autoEnsureAttempted) return;
  if (state.butler.kind !== 'real' || !state.butler.data) return;
  const binding = bindingOf();
  if (!binding || binding.resolvedBy !== 'config' || binding.available !== false) return;
  if (typeof binding.sessionId === 'string' && binding.sessionId !== '') return;
  if (!binding.agentPreset) {
    autoEnsureAttempted = true;
    setBindNote('配置缺少 butler.agentPreset：拒绝自动创建（需先在 cordis.patch.yml 配好领导预设）', true);
    return;
  }
  if (INJECTED_WRITE === null || typeof INJECTED_WRITE.token !== 'string' || INJECTED_WRITE.token === '') return;
  autoEnsureAttempted = true;
  void rebuildButlerSession();
}

/** 真会话桥的按钮绑定（只做一次；单个按钮失败不掐断另一个）。 */
function initButlerSessionActions() {
  const open = $('#openOfficialBtn');
  if (open) open.addEventListener('click', function () { void openButlerSession(); });
  const pin = $('#pinBtn');
  if (pin) pin.addEventListener('click', function () { void pinButlerSession(); });
}
