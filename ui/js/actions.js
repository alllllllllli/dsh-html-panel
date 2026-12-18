/* =====================================================================
 * 常用动作 —— 真实动作（0.3.0 通道原样保留）
 *
 * 三条通道，按「谁有权限」拆开，页面只发动作 id，绝不放任意路径/命令：
 *   DSH 客户端（panel-action postMessage → lib/client.js 执行）
 *     new-session / dispatch / dispatch-draft
 *   宿主 action 路由（同源 POST api/action → lib/actions.js 执行）
 *     probe-memory / latest-report / open-reports-folder
 *   页面本地
 *     board（用 api/board 已拿到的真实 origin 打开）
 * 回执只有四种状态：成功 / 失败 / 暂不支持 / 进行中；不存在本地假回执。
 * ===================================================================== */
const RECEIPT_STATES = { ok: '成功', fail: '失败', unsupported: '暂不支持', pending: '进行中' };
const MAX_RECEIPTS = 8;
const CLIENT_ACTION_TIMEOUT_MS = 2500;
const ACTION_TIMEOUT_MS = 9000;
const receipts = [];
const pendingClientActions = new Map();
let clientActionSeq = 0;

function actionById(id) {
  return MOCK.actions.filter(function (item) { return item.id === id; })[0] || null;
}
function actionLabel(id) {
  const action = actionById(id);
  if (action) return action.label;
  if (id === 'open-reports-folder') return '打开报告目录';
  if (id === 'restart-dsh') return '重启 DSH';
  if (id === 'butler-say') return '发送给大管家';
  if (id === 'butler-session') return '专属会话';
  return String(id || '动作');
}
function clockTime() {
  const now = new Date();
  return pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
}
function renderActions() {
  const list = $('#actionList');
  if (!list) return;
  list.innerHTML = MOCK.actions.map(function (action) {
    return '<button class="action" type="button" data-action="' + action.id + '" aria-label="' + esc(action.label + '：' + action.desc) + '" title="' + esc(action.desc) + '">' +
      '<span class="act-ico" aria-hidden="true">' + action.ico + '</span>' +
      '<span class="act-label">' + esc(action.label) + '</span>' +
    '</button>';
  }).join('');
  if (!list.dataset.bound) {
    list.dataset.bound = '1';
    list.addEventListener('click', function (event) {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      fireAction(button.getAttribute('data-action'));
    });
  }
}
/** 「看板」按钮的地址来自 api/board 的 source.origin。按钮始终可点：不可达时点一下给出原因回执，不静默置灰。 */
function renderBoardAction() {
  const button = $('#actionList [data-action="board"]');
  if (!button) return;
  const board = state.board;
  if (board.kind === 'real' && board.data.source && board.data.source.origin) {
    button.title = '打开共享板 ' + board.data.source.origin;
  } else if (board.kind === 'unconfigured') {
    button.title = '板未配置（点击查看原因）';
  } else if (board.kind === 'mock') {
    button.title = '板不可达（点击查看原因）';
  } else {
    button.title = '等待共享板数据…';
  }
}
function addReceipt(id, stateName, text, hint) {
  const receipt = {
    id: 'action-' + Date.now() + '-' + receipts.length,
    time: clockTime(),
    label: actionLabel(id),
    state: stateName,
    text: text,
    hint: hint || null,
    link: null
  };
  receipts.unshift(receipt);
  if (receipts.length > MAX_RECEIPTS) receipts.length = MAX_RECEIPTS;
  renderReceipts();
  return receipt;
}
function updateReceipt(receipt, result) {
  const ok = !!(result && result.ok === true);
  receipt.state = ok ? 'ok' : (result && result.unsupported === true ? 'unsupported' : 'fail');
  receipt.text = ok ? String(result.detail || '成功') : String((result && result.reason) || '失败（无原因）');
  receipt.hint = result && result.hint ? result.hint : null;
  receipt.link = result && result.link ? result.link : null;
  renderReceipts();
  return receipt;
}
/** 回执列表：全部用 DOM 构建 + textContent，动态 URL 只进 href（不拼 HTML）。 */
function renderReceipts() {
  const list = $('#receiptList');
  const box = $('#receipts');
  if (!list) return;
  // 空态不占位：整块回执条在 0 条回执时收起（只留标题行由 CSS 折叠），有回执才展开。
  if (box) box.setAttribute('data-count', String(receipts.length));
  list.innerHTML = '';
  if (receipts.length) {
    receipts.forEach(function (receipt) {
      const li = document.createElement('li');
      const time = document.createElement('span');
      time.className = 't';
      time.textContent = receipt.time;
      li.appendChild(time);
      const body = document.createElement('span');
      body.className = 'r-body';
      const label = document.createElement('b');
      label.textContent = receipt.label;
      body.appendChild(label);
      body.appendChild(document.createTextNode(' '));
      const badge = document.createElement('span');
      badge.className = 'r-state ' + receipt.state;
      badge.textContent = RECEIPT_STATES[receipt.state] || receipt.state;
      body.appendChild(badge);
      const text = document.createElement('span');
      text.className = 'r-text';
      text.textContent = receipt.text;
      body.appendChild(text);
      if (receipt.hint || receipt.link) {
        const row = document.createElement('span');
        row.className = 'r-actions';
        if (receipt.hint && receipt.hint.action) {
          const hint = document.createElement('button');
          hint.type = 'button';
          hint.className = 'r-hint';
          hint.setAttribute('data-hint-action', receipt.hint.action);
          hint.textContent = receipt.hint.label || actionLabel(receipt.hint.action);
          hint.addEventListener('click', function () { fireAction(receipt.hint.action); });
          row.appendChild(hint);
        }
        if (receipt.link && typeof receipt.link.href === 'string') {
          const link = document.createElement('a');
          link.className = 'r-link';
          link.href = receipt.link.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = receipt.link.label || '手动打开';
          row.appendChild(link);
        }
        body.appendChild(row);
      }
      li.appendChild(body);
      list.appendChild(li);
    });
  }
  const clear = $('#clearReceipt');
  if (clear) clear.disabled = receipts.length === 0;
}
/** 打开新标签页；返回是否真的打开了（弹窗被拦时 false）。 */
function openExternal(url) {
  try {
    const opened = window.open(url, '_blank');
    if (!opened) return false;
    try { opened.opener = null; } catch (error) { /* 某些内核只读 */ }
    return true;
  } catch (error) {
    return false;
  }
}
function parentTargetOrigin() {
  try {
    return window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
  } catch (error) {
    return '*';
  }
}
/** DSH 客户端动作：postMessage 给父窗口（lib/client.js 收），requestId 等回执；超时如实报。
 *  1.3.0：可带 payload（目前只有 sessionId）；真会话桥（打开/置顶）给更长超时，
 *  但仍必须有兜底：超时/无回执 → 页面回执里写明原因，绝不静默。 */
function callClient(action, payload, timeoutMs) {
  const extra = payload && typeof payload === 'object' ? payload : {};
  const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : CLIENT_ACTION_TIMEOUT_MS;
  return new Promise(function (resolvePromise) {
    if (window.parent === window) {
      resolvePromise({ ok: false, unsupported: true, code: 'no-host', reason: '当前页面不在 DSH 面板 iframe 里（独立打开），该动作需要 DSH 客户端。' });
      return;
    }
    const requestId = 'req-' + (++clientActionSeq) + '-' + Date.now();
    const timer = setTimeout(function () {
      pendingClientActions.delete(requestId);
      const seconds = budget % 1000 === 0 ? String(budget / 1000) : (budget / 1000).toFixed(1);
      resolvePromise({ ok: false, unsupported: true, code: 'client-timeout', reason: 'DSH 客户端 ' + seconds + ' 秒内没响应动作（client.js 改动需重启 DSH 后生效）。' });
    }, budget);
    pendingClientActions.set(requestId, { resolve: resolvePromise, timer: timer });
    try {
      const messageSessionId = typeof extra.sessionId === 'string' ? extra.sessionId : '';
      window.parent.postMessage({ type: 'panel-action', action: action, requestId: requestId, ...(messageSessionId === '' ? {} : { sessionId: messageSessionId }) }, parentTargetOrigin());
    } catch (error) {
      clearTimeout(timer);
      pendingClientActions.delete(requestId);
      resolvePromise({ ok: false, code: 'post-failed', reason: '动作消息发送失败：' + shortReason(error) });
    }
  });
}
window.addEventListener('message', function (event) {
  if (window.parent === window || event.source !== window.parent) return;
  const data = event.data;
  if (!data || typeof data !== 'object' || data.type !== 'panel-action-result') return;
  const requestId = String(data.requestId || '');
  const pending = pendingClientActions.get(requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingClientActions.delete(requestId);
  pending.resolve(data);
});
/** 宿主 action 路由：同源 POST api/action，body 只有白名单动作 id。 */
async function postAction(action) {
  let response;
  try {
    response = await fetch('api/action', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ action: action }),
      signal: timeoutSignal(ACTION_TIMEOUT_MS)
    });
  } catch (error) {
    return { ok: false, code: 'action-unreachable', reason: '请求宿主动作路由失败：' + shortReason(error) };
  }
  // 老宿主没有 exact handler 路由：POST 会被 prefix resource 的 webserver 直接
  // 拒成 405（空体），所以先按状态码给出可读原因，再解析 JSON。
  if (response.status === 405) {
    return { ok: false, unsupported: true, code: 'action-route-missing', reason: '宿主还没有可用的 api/action 路由（HTTP 405）：新版 Host 需要重启 DSH 后生效。' };
  }
  if (response.status === 403) {
    return { ok: false, code: 'action-forbidden', reason: '宿主拒绝了动作请求（HTTP 403）：来源校验不通过。' };
  }
  if (response.status === 413 || response.status === 415) {
    return { ok: false, code: 'action-rejected', reason: '宿主拒收了动作请求（HTTP ' + response.status + '）：请求体或类型不符合要求。' };
  }
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    return { ok: false, code: 'action-bad-response', reason: '宿主动作路由返回非 JSON（HTTP ' + response.status + '）' };
  }
  if (!data || typeof data !== 'object') {
    return { ok: false, code: 'action-bad-response', reason: '宿主动作路由返回体不是对象（HTTP ' + response.status + '）' };
  }
  if (response.status === 404) {
    return { ok: false, unsupported: true, code: 'action-route-missing', reason: '宿主还没有 api/action 路由：新版 Host 需要重启 DSH 后生效。' };
  }
  return data;
}
