/* =====================================================================
 * 记忆页状态
 * ===================================================================== */
function renderMemory() {
  const mem = state.memory || { kind: 'idle' };
  const stateEl = $('#memoryState');
  const badge = $('#memoryBadge');
  const badgeText = $('#memoryBadgeText');
  if (stateEl) {
    if (mem.kind === 'ok') stateEl.textContent = '可达：' + mem.origin + '（探测 ' + mem.latencyMs + 'ms）—— 已尝试打开 Studio 新标签页。';
    else if (mem.kind === 'fail') stateEl.textContent = '不可达：' + mem.reason;
    else if (mem.kind === 'probing') stateEl.textContent = '探测中…（宿主动作路由 probe-memory）';
    else stateEl.textContent = '未探测：点「探测并打开 Studio」会走宿主动作路由 api/action 真探测 OpenViking，可达才打开新标签页。';
  }
  if (badge && badgeText) {
    if (mem.kind === 'ok') { badge.setAttribute('data-kind', 'real'); badgeText.textContent = '可达'; }
    else if (mem.kind === 'fail') { badge.setAttribute('data-kind', 'missing'); badgeText.textContent = '不可达'; }
    else if (mem.kind === 'probing') { badge.setAttribute('data-kind', 'mock'); badgeText.textContent = '探测中'; }
    else { badge.setAttribute('data-kind', 'idle'); badgeText.textContent = '未探测'; }
  }
}

/* =====================================================================
 * 待办（localStorage，0.3.0 能力保留）
 * ===================================================================== */
let storageOk = true;
let todos = [];
function loadTodos() {
  let loaded = null;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        loaded = arr.filter(function (todo) { return todo && typeof todo.text === 'string'; }).map(function (todo) {
          return { id: String(todo.id || Math.random()), text: String(todo.text).slice(0, 80), done: !!todo.done };
        });
      }
    }
  } catch (error) {
    storageOk = false;
  }
  if (loaded && loaded.length) {
    todos = loaded;
  } else {
    todos = MOCK.todosSeed.map(function (todo, index) {
      return { id: 'seed-' + index, text: todo.text, done: todo.done };
    });
    saveTodos();
  }
  updateStoreHint();
}
function saveTodos() {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(todos));
    storageOk = true;
  } catch (error) {
    storageOk = false;
  }
  updateStoreHint();
}
function updateStoreHint() {
  const hint = $('#storeHint');
  if (!hint) return;
  // 0.9.5：正常态不常驻占一行（键名进 title）；只有存储不可用这种真异常才显示。
  if (storageOk) {
    hint.className = 'store-hint sr-only';
    hint.textContent = '待办保存在 localStorage（' + STORE_KEY + '），刷新页面不丢。';
    hint.title = hint.textContent;
  } else {
    hint.className = 'store-hint bad';
    hint.textContent = 'localStorage 不可用，本次改动只保存在内存里（刷新会丢）。';
  }
}
function renderTodos() {
  const list = $('#todoList');
  if (!list) return;
  list.innerHTML = '';
  todos.forEach(function (todo) {
    const li = document.createElement('li');
    li.className = 'todo' + (todo.done ? ' is-done' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = todo.done;
    cb.id = 'todo-cb-' + todo.id;
    cb.setAttribute('aria-label', '标记完成：' + todo.text);
    cb.addEventListener('change', function () {
      todo.done = cb.checked;
      saveTodos();
      renderTodos();
      toast(cb.checked ? '已完成：' + todo.text : '已恢复：' + todo.text);
    });
    const label = document.createElement('label');
    label.htmlFor = cb.id;
    label.textContent = todo.text;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.textContent = '✕';
    del.setAttribute('aria-label', '删除待办：' + todo.text);
    del.addEventListener('click', function () {
      todos = todos.filter(function (item) { return item.id !== todo.id; });
      saveTodos();
      renderTodos();
      toast('已删除：' + todo.text);
    });
    li.appendChild(cb);
    li.appendChild(label);
    li.appendChild(del);
    list.appendChild(li);
  });
  const left = todos.filter(function (todo) { return !todo.done; }).length;
  const count = $('#todoCount');
  if (count) count.textContent = todos.length + ' 项';
  const summary = $('#todoSummary');
  if (summary) summary.textContent = left + ' 项未完成 / 共 ' + todos.length + ' 项';
  const empty = $('#todoEmpty');
  if (empty) empty.hidden = todos.length !== 0;
  const clear = $('#clearDone');
  if (clear) clear.disabled = todos.every(function (todo) { return !todo.done; });
}
function addTodo(text) {
  const clean = text.trim().slice(0, 80);
  if (!clean) { toast('待办内容不能为空'); return; }
  todos.push({ id: 't-' + Date.now() + '-' + Math.floor(Math.random() * 999), text: clean, done: false });
  saveTodos();
  renderTodos();
  toast('已添加待办：' + clean);
}
function initTodos() {
  loadTodos();
  renderTodos();
  const form = $('#todoForm');
  if (form) form.addEventListener('submit', function (event) {
    event.preventDefault();
    const input = $('#todoInput');
    addTodo(input.value);
    input.value = '';
    input.focus();
  });
  const clear = $('#clearDone');
  if (clear) clear.addEventListener('click', function () {
    const count = todos.filter(function (todo) { return todo.done; }).length;
    if (!count) return;
    todos = todos.filter(function (todo) { return !todo.done; });
    saveTodos();
    renderTodos();
    toast('已清除 ' + count + ' 项已完成待办');
  });
}

/* ---------- 事件委托：任务行展开 / 收起 ---------- */
function toggleItem(button) {
  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!expanded));
  const detail = document.getElementById(button.getAttribute('aria-controls'));
  if (detail) detail.hidden = expanded;
}
