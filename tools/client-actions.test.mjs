#!/usr/bin/env node
/**
 * tools/client-actions.test.mjs —— 浏览器半 `lib/client.js` 的动作分派单元测试。
 * 零依赖，node:test + node:vm：在沙箱里加载真实的 client.js（不启动 DSH、不启动
 * 浏览器），把 `window.__DSH_HTML_PANEL_TEST__` 打开后取到测试钩子，直接验证
 * `runClientAction` 的每个分支与 `apply()` 的挂载行为。
 *
 * 用法: node --test tools/client-actions.test.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_FILE = resolve(ROOT, 'lib', 'client.js')

/** Load the real browser-half bundle in a sandbox and return its hooks. */
async function loadClientBundle() {
  const source = await readFile(CLIENT_FILE, 'utf8')
  const captured = []
  const listeners = []
  const windowObject = {
    __ModuleLoader__: { load: definition => captured.push(definition) },
    __DSH_HTML_PANEL_TEST__: true,
    location: { origin: 'http://127.0.0.1:51539' },
    addEventListener: (name, fn) => listeners.push({ name, fn }),
    removeEventListener: () => {},
    postMessage: () => {},
  }
  windowObject.window = windowObject
  const sandbox = {
    window: windowObject,
    document: { baseURI: 'http://127.0.0.1:51539/' },
    console,
    URL,
    setTimeout,
    clearTimeout,
    Date,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })

  assert.equal(captured.length, 1, 'client.js 只注册一个模块 factory')
  const definition = captured[0]
  assert.equal(definition.id, 'dsh-html-panel')
  const reactStub = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef: () => ({ current: null }),
  }
  const mod = definition.factory(spec => {
    if (spec === 'react') return reactStub
    throw new Error('unexpected require: ' + spec)
  })
  assert.equal(typeof mod.apply, 'function')
  assert.equal(JSON.stringify(mod.inject), '["slots"]', '不硬依赖 uiWorkspace：面板必须能先挂起来')
  const hook = sandbox.window.__dshHtmlPanelTest
  assert.ok(hook && typeof hook.runClientAction === 'function', '测试钩子只在测试宿主里暴露')
  return { mod, hook, listeners, sandbox }
}

/** uiWorkspace stub recording startSession/openSession/pinSession calls. */
function fakeUiWorkspace() {
  const calls = []
  return {
    calls,
    startSession(workspaceId, options) {
      calls.push({ kind: 'startSession', workspaceId, options })
    },
    openSession(sessionId) {
      calls.push({ kind: 'openSession', sessionId })
    },
    pinSession(sessionId) {
      calls.push({ kind: 'pinSession', sessionId })
      return Promise.resolve()
    },
  }
}

test('unknown / malformed action ids are refused before any service call', async () => {
  const { hook } = await loadClientBundle()
  for (const action of ['open-calculator', 'restart-dsh', '', null, 42]) {
    const result = hook.runClientAction(action, { get: () => fakeUiWorkspace() })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'unknown-action')
  }
})

test('new-session calls the real uiWorkspace.startSession() entry with no arguments', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const result = hook.runClientAction('new-session', { get: name => (name === 'uiWorkspace' ? uiWorkspace : undefined) })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'session-requested')
  assert.match(result.detail, /uiWorkspace\.startSession/)
  assert.equal(uiWorkspace.calls.length, 1)
  assert.equal(uiWorkspace.calls[0].workspaceId, undefined)
  assert.equal(uiWorkspace.calls[0].options, undefined)
})

test('new-session without uiWorkspace says 暂不支持 and points at Ctrl+Alt+N', async () => {
  const { hook } = await loadClientBundle()
  const result = hook.runClientAction('new-session', { get: () => undefined })
  assert.equal(result.ok, false)
  assert.equal(result.unsupported, true)
  assert.equal(result.code, 'ui-workspace-unavailable')
  assert.match(result.reason, /Ctrl\+Alt\+N/)
})

test('a throwing service accessor degrades to 暂不支持 instead of throwing', async () => {
  const { hook } = await loadClientBundle()
  const result = hook.runClientAction('new-session', { get: () => { throw new Error('service exploded') } })
  assert.equal(result.ok, false)
  assert.equal(result.unsupported, true)
  assert.equal(result.code, 'ui-workspace-unavailable')
})

test('dispatch is never faked: unsupported reason + a real draft fallback hint', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const result = hook.runClientAction('dispatch', { get: () => uiWorkspace })
  assert.equal(result.ok, false)
  assert.equal(result.unsupported, true)
  assert.equal(result.code, 'mesh-tool-unavailable')
  assert.match(result.reason, /mesh_dispatch/)
  assert.equal(JSON.stringify(result.hint), JSON.stringify({ action: 'dispatch-draft', label: '在新会话草稿里填入 mesh_dispatch 提示' }))
  assert.equal(uiWorkspace.calls.length, 0, 'dispatch 不能偷偷调用任何会话/工具服务')
})

test('dispatch-draft opens a real draft with the mesh_dispatch prompt appended', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const result = hook.runClientAction('dispatch-draft', { get: () => uiWorkspace })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'draft-opened')
  assert.equal(uiWorkspace.calls.length, 1)
  const call = uiWorkspace.calls[0]
  assert.equal(call.workspaceId, undefined)
  assert.equal(call.options.whenDraftExists, 'append')
  assert.match(call.options.prompt, /mesh_task_create/)
  assert.match(call.options.prompt, /mesh_dispatch/)
})

test('open-session calls the real uiWorkspace.openSession(id) (official one-click jump)', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const sessionId = 'session-c398dc6d-07d9-4493-addf-adc701bc29b3'
  const result = hook.runClientAction('open-session', { get: name => (name === 'uiWorkspace' ? uiWorkspace : undefined) }, { sessionId })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'session-opened')
  assert.equal(result.sessionId, sessionId)
  assert.match(result.detail, /uiWorkspace\.openSession/)
  assert.deepEqual(uiWorkspace.calls, [{ kind: 'openSession', sessionId }])
})

test('open-session refuses malformed ids before touching any service', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  for (const sessionId of ['', 's-butler', 'session-x', 'session-bad id', 'session-' + 'x'.repeat(200), null, 42, {}]) {
    const result = hook.runClientAction('open-session', { get: () => uiWorkspace }, { sessionId })
    assert.equal(result.ok, false, '非法 id 应拒绝：' + JSON.stringify(sessionId))
    assert.equal(result.code, 'bad-session-id')
  }
  assert.equal(uiWorkspace.calls.length, 0, '非法 id 不能调用任何 client 服务')
})

test('open-session without uiWorkspace.openSession is an honest unsupported reply', async () => {
  const { hook } = await loadClientBundle()
  const result = hook.runClientAction('open-session', { get: () => ({ startSession() {} }) }, { sessionId: 'session-12345678' })
  assert.equal(result.ok, false)
  assert.equal(result.unsupported, true)
  assert.equal(result.code, 'ui-workspace-unavailable')
  assert.match(result.reason, /重启 DSH/)
})

test('open-session surfaces a throwing openSession as a readable failure', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = { openSession() { throw new Error('navigation store gone') } }
  const result = hook.runClientAction('open-session', { get: () => uiWorkspace }, { sessionId: 'session-12345678' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'open-session-failed')
  assert.match(result.reason, /navigation store gone/)
})

test('pin-session awaits the official uiWorkspace.pinSession(id) and reports success', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const sessionId = 'session-c398dc6d-07d9-4493-addf-adc701bc29b3'
  const result = await hook.runClientAction('pin-session', { get: name => (name === 'uiWorkspace' ? uiWorkspace : undefined) }, { sessionId })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'session-pinned')
  assert.match(result.detail, /uiWorkspace\.pinSession/)
  assert.deepEqual(uiWorkspace.calls, [{ kind: 'pinSession', sessionId }])
})

test('pin-session failure becomes a readable receipt instead of a throw', async () => {
  const { hook } = await loadClientBundle()
  const uiWorkspace = {
    pinSession() { return Promise.reject(new Error('pin rejected by host')) },
  }
  const result = await hook.runClientAction('pin-session', { get: () => uiWorkspace }, { sessionId: 'session-12345678' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'pin-session-failed')
  assert.match(result.reason, /置顶失败/)
  assert.match(result.reason, /pin rejected by host/)
  assert.equal(/ at /.test(result.reason), false, '不得把 stack 回给页面')
})

test('open-session / pin-session appear in the whitelist reported to tests', async () => {
  const { hook } = await loadClientBundle()
  for (const action of ['open-session', 'pin-session']) {
    assert.ok(hook.CLIENT_ACTIONS.includes(action), 'CLIENT_ACTIONS 缺：' + action)
  }
  assert.equal(hook.CLIENT_ACTIONS.includes('open-calculator'), false)
})

test('message bridge: 面板 postMessage open-session/pin-session → 真实调用官方 uiWorkspace', async () => {
  const { mod, listeners } = await loadClientBundle()
  const uiWorkspace = fakeUiWorkspace()
  const registrations = []
  const ctx = {
    get: () => uiWorkspace,
    effect: fn => fn(),
    slots: {
      inject: (slot, callback) => callback(),
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  const main = registrations.find(item => item.options.name === 'main')
  assert.ok(main && typeof main.component === 'function', '必须注册 main 组件')
  // 渲染组件到「假 React 树」，取出 iframe 的 ref 回调并挂一个假 contentWindow。
  const tree = main.component()
  const iframe = tree && Array.isArray(tree.children) ? tree.children[0] : null
  assert.ok(iframe && iframe.props && typeof iframe.props.ref === 'function', '组件必须给 iframe 挂 ref')
  const replies = []
  const fakeElement = { contentWindow: { postMessage: (message, origin) => replies.push({ message, origin }) } }
  iframe.props.ref(fakeElement)
  const messageHandler = listeners.find(item => item.name === 'message').fn
  const sessionId = 'session-c398dc6d-07d9-4493-addf-adc701bc29b3'

  messageHandler({ source: fakeElement.contentWindow, data: { type: 'panel-action', action: 'open-session', requestId: 'r-open', sessionId } })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(uiWorkspace.calls[0], { kind: 'openSession', sessionId }, '消息桥必须真的调用 openSession')
  assert.equal(replies.at(-1).message.type, 'panel-action-result')
  assert.equal(replies.at(-1).message.requestId, 'r-open')
  assert.equal(replies.at(-1).message.ok, true)
  assert.equal(replies.at(-1).message.code, 'session-opened')

  messageHandler({ source: fakeElement.contentWindow, data: { type: 'panel-action', action: 'pin-session', requestId: 'r-pin', sessionId } })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(uiWorkspace.calls[1], { kind: 'pinSession', sessionId }, '消息桥必须真的调用 pinSession')
  assert.equal(replies.at(-1).message.requestId, 'r-pin')
  assert.equal(replies.at(-1).message.ok, true)
  assert.equal(replies.at(-1).message.code, 'session-pinned')

  // 非法 id 经消息桥也必须是可读失败回执（不是静默）。
  messageHandler({ source: fakeElement.contentWindow, data: { type: 'panel-action', action: 'open-session', requestId: 'r-bad', sessionId: 'not-a-session' } })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(replies.at(-1).message.requestId, 'r-bad')
  assert.equal(replies.at(-1).message.ok, false)
  assert.equal(replies.at(-1).message.code, 'bad-session-id')
})

test('apply() mounts the slots and listens for panel messages without touching DOM of the page', async () => {
  const { mod, listeners } = await loadClientBundle()
  const registrations = []
  const injections = []
  const disposers = []
  const ctx = {
    get: () => undefined,
    effect: fn => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    slots: {
      inject: (slot, callback) => { injections.push(slot); callback() },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
  }
  assert.doesNotThrow(() => mod.apply(ctx))
  assert.deepEqual(injections, ['main', 'sidebar.panellist'])
  assert.equal(registrations.length, 2)
  assert.equal(registrations[0].options.key, 'dsh-html-panel')
  assert.equal(registrations[1].options.id, 'dsh-html-panel')
  assert.equal(registrations[1].options.label, '大管家')
  const messageListeners = listeners.filter(item => item.name === 'message')
  assert.equal(messageListeners.length, 1, '只注册一个 message 监听')
  // 非本面板 iframe 的消息（source 不匹配）不能触发任何动作
  assert.doesNotThrow(() => messageListeners[0].fn({ source: null, data: { type: 'panel-action', action: 'new-session' } }))
  assert.equal(disposers.length, 1)
  assert.doesNotThrow(() => disposers[0]())
})

test('nothing in the browser half touches child processes or the filesystem', async () => {
  const source = await readFile(CLIENT_FILE, 'utf8')
  for (const forbidden of ['child_process', 'spawn(', 'explorer.exe', 'fs/promises', 'readFile(']) {
    assert.ok(!source.includes(forbidden), '浏览器半不应出现 ' + forbidden)
  }
})
