#!/usr/bin/env node
/**
 * tools/cdp-route.mjs —— 用 Edge headless + CDP 实测设置页「网络路线」区块：
 *   - GET api/butler/route fixture → 每台设备一行（行数 = 设备数）；
 *   - 行内下拉改成 iroh → 真的发出 POST api/butler/route（带页面注入 token、body 只含偏好）；
 *   - POST 后实际路线异步生效：「测试」轮询把「已生效」写回该行（不假装即时）；
 *   - 1440 / 1000 / 820 三档宽度：无横向溢出、820 档走两行布局（理由列独占一行）；
 *   - 截图写 tools/shots/，结构化报告写 tools/shots/cdp-route-report.json。
 *
 * 零依赖（Node 内置 WebSocket/fetch），临时 HTTP fixture + 临时 Edge profile，结束清理。
 */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PAGE_FILE = path.join(ROOT, 'public', 'index.html')
const OUT_DIR = path.join(ROOT, 'tools', 'shots')
const ROUTE = '/dsh-html-panel'
const INJECTED_TOKEN = 'cdp-route-test-token'
const WRITE_MARKER = '/*__DSH_PANEL_WRITE__*/null'

/* ───────────────────────── fixture 数据 ───────────────────────── */

function routeSnapshot() {
  return {
    generatedAt: new Date().toISOString(),
    ok: true,
    prefs: { default: 'auto', devices: { server: { mode: 'ssh' } } },
    prefsSource: { source: 'file', fallback: false },
    carrier: { configured: true, started: true, transport: 'iroh', fallbackTransport: 'ssh' },
    interconnect: { available: true },
    devices: [
      { name: 'server', managed: true, preference: 'ssh', preferenceSource: 'device', actual: { mode: 'frp', fallback: false, source: 'carrier' }, health: 'degraded', link: 'up', origin: '127.0.0.1:13080', latencyMs: null, availableModes: ['auto', 'iroh', 'ssh', 'frp'], degradedReason: 'ssh 不可用：没有配置 sshCommand', lastError: '探活失败：read ECONNRESET（1/2）' },
      { name: 'cloud', managed: true, preference: 'auto', preferenceSource: 'auto', actual: { mode: 'ssh', fallback: false, source: 'carrier' }, health: 'up', link: 'up', origin: '127.0.0.1:13085', latencyMs: 12, availableModes: ['auto', 'ssh', 'frp'], degradedReason: null, lastError: null },
      { name: 'mcloud', managed: true, preference: 'iroh', preferenceSource: 'device', actual: { mode: 'iroh', fallback: false, source: 'carrier' }, health: 'up', link: 'up', origin: '127.0.0.1:13086', latencyMs: 8, availableModes: ['auto', 'iroh', 'ssh'], degradedReason: null, lastError: null },
      { name: 's5', managed: false, preference: 'auto', preferenceSource: 'auto', actual: { mode: null, fallback: false, source: 'external' }, health: 'down', link: 'down', origin: '127.0.0.1:13082', latencyMs: null, availableModes: ['auto'], degradedReason: null, lastError: null, note: '外部链路（不由本插件承载）：只观测，路线偏好不会自动生效' },
    ],
    ignoredDevices: [],
  }
}

const FIXED_NOW = '2026-11-29T02:00:00.000Z'
const FIXTURES = {
  'api/cluster': { generatedAt: FIXED_NOW, interconnect: true, self: { instanceId: 'pc-ky614' }, peers: [{ instanceId: 'server', origin: '127.0.0.1:13080', link: 'up' }, { instanceId: 'cloud', origin: '127.0.0.1:13085', link: 'up' }, { instanceId: 'mcloud', origin: '127.0.0.1:13086', link: 'up' }, { instanceId: 's5', origin: '127.0.0.1:13082', link: 'down' }], board: null },
  'api/board': { generatedAt: FIXED_NOW, configured: false, tasks: [], events: [], cached: false },
  'api/host': { generatedAt: FIXED_NOW, hostname: 'pc-ky614', os: { platform: 'win32', release: '10.0.26200', uptimeSec: 3600 }, memory: { totalBytes: 34359738368, freeBytes: 17179869184, ratio: 0.5 }, cpu: { count: 12, load1: 0.2 }, disks: [] },
  'api/tiers': { generatedAt: FIXED_NOW, root: { id: 'pc-ky614' }, nodes: [], source: { local: 0, remote: [], cached: false } },
  'api/alerts': { generatedAt: FIXED_NOW, counts: { high: 0, medium: 0, low: 0 }, alerts: [], source: { rules: 0, taxonomy: 'fixture', board: 'ok', tiers: 'ok' } },
  'api/butler/sessions': { generatedAt: FIXED_NOW, root: { id: 'pc-ky614' }, nodes: [], remote: [], binding: { available: false, reason: 'fixture：未绑定' }, total: 0 },
  'api/butler/dialog': { available: false, reason: 'fixture 不提供对话', messages: [], hasMore: false, cursor: null },
  'api/butler/continuity': { available: false, reason: 'fixture' },
  'api/butler/context': { available: false, reason: 'fixture' },
}

/* ───────────────────────── 同源 fixture 服务器 ───────────────────────── */

async function startFixtureServer() {
  const state = {
    snapshot: routeSnapshot(),
    posts: [],
    routeGets: 0,
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const pathname = url.pathname
    const sendJson = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (pathname === `${ROUTE}/index.html` || pathname === `${ROUTE}/`) {
      let html = await readFile(PAGE_FILE, 'utf8')
      // 与 Host 的 injectWriteConfig 一致：把页面 token 注入 HTML（token 只用于请求头）。
      if (html.includes(WRITE_MARKER)) {
        html = html.replace(WRITE_MARKER, '/*__DSH_PANEL_WRITE__*/' + JSON.stringify({
          allowWrite: false, label: '大管家 · 常驻', token: INJECTED_TOKEN, sessionId: '',
        }))
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(html)
      return
    }
    if (pathname === `${ROUTE}/index.css` || pathname === `${ROUTE}/index.js`) {
      const type = pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
      res.end(await readFile(path.join(path.dirname(PAGE_FILE), path.basename(pathname))))
      return
    }
    if (pathname === `${ROUTE}/api/butler/route`) {
      if (req.method === 'POST') {
        let raw = ''
        for await (const chunk of req) raw += chunk
        let body = null
        try { body = JSON.parse(raw) } catch { body = null }
        state.posts.push({ body, headers: req.headers })
        const devices = body && typeof body.devices === 'object' && body.devices !== null ? body.devices : {}
        if (body && typeof body.default === 'string') state.snapshot.prefs.default = body.default
        const touched = []
        for (const [name, value] of Object.entries(devices)) {
          const mode = value && typeof value === 'object' ? value.mode : value
          if (typeof mode !== 'string') continue
          touched.push(name)
          if (mode === 'auto') delete state.snapshot.prefs.devices[name]
          else state.snapshot.prefs.devices[name] = { mode }
          state.snapshot.devices.forEach(device => {
            if (device.name !== name) return
            device.preference = mode
            device.preferenceSource = mode === 'auto' ? 'auto' : 'device'
            // 承载层按偏好重连是异步的：700ms 后实际路线才变（页面「测试」轮询等它）。
            if (device.managed !== true || mode === 'auto') return
            setTimeout(() => {
              device.actual = { mode, fallback: false, source: 'carrier' }
              device.health = 'up'
              device.latencyMs = 9
              device.degradedReason = null
              device.lastError = null
            }, 700)
          })
        }
        sendJson(200, {
          ok: true,
          preference: state.snapshot.prefs,
          changed: touched.length > 0,
          touched,
          defaultChanged: false,
          apply: 'async',
        })
        return
      }
      state.routeGets += 1
      sendJson(200, state.snapshot)
      return
    }
    for (const [apiPath, fixture] of Object.entries(FIXTURES)) {
      if (pathname === `${ROUTE}/${apiPath}`) {
        sendJson(200, fixture)
        return
      }
    }
    if (pathname === '/' || pathname === '/index.html') {
      // 官方视图 iframe 的兜底壳：不包含 DSH boot，页面会尽快回退自绘视图。
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>fixture shell</title></head><body><div id="root"></div></body></html>')
      return
    }
    if (pathname === '/favicon.ico') {
      res.writeHead(204, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
    res.end('not found')
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  return {
    state,
    pageUrl: `http://127.0.0.1:${port}${ROUTE}/index.html`,
    close: () => new Promise(done => { server.close(done); server.closeAllConnections?.() }),
  }
}

/* ───────────────────────── 最小 CDP 客户端（与 cdp-live 同口径） ───────────────────────── */
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find(p => existsSync(p))

async function pickPort(start) {
  for (let port = start; port < start + 20; port += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(400) })
      continue
    } catch {
      return port
    }
  }
  throw new Error('no free CDP port')
}

async function launchEdge(port, profileDir) {
  const { spawn } = await import('node:child_process')
  const child = spawn(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-component-update',
    '--force-device-scale-factor=1',
    '--window-size=1440,1000',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: 'ignore' })
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) })).json()
      if (info && info.webSocketDebuggerUrl) return child
    } catch {
      /* 还没起来 */
    }
    await new Promise(done => setTimeout(done, 250))
  }
  child.kill()
  throw new Error('Edge CDP did not come up')
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let nextId = 0
  const pending = new Map()
  const handlers = new Map()
  ws.addEventListener('message', event => {
    let msg
    try {
      msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
    } catch {
      return
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error('CDP ' + JSON.stringify(msg.error)))
      else p.resolve(msg.result)
      return
    }
    if (msg.method && handlers.has(msg.method)) {
      for (const fn of handlers.get(msg.method)) {
        try { fn(msg.params) } catch { /* 观察器异常不影响页面 */ }
      }
    }
  })
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true })
    ws.addEventListener('error', event => reject(new Error('ws error ' + String((event && event.message) || event))), { once: true })
  })
  function send(method, params = {}) {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  function on(method, fn) {
    handlers.set(method, [...(handlers.get(method) || []), fn])
  }
  function once(method, timeout = 20_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting ' + method)), timeout)
      const fn = params => {
        clearTimeout(timer)
        handlers.set(method, (handlers.get(method) || []).filter(f => f !== fn))
        resolve(params)
      }
      on(method, fn)
    })
  }
  return { ws, opened, send, on, once }
}

/* ───────────────────────── 主流程 ───────────────────────── */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail })
  process.stdout.write((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '') + '\n')
}

async function waitFor(evaluate, expression, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await evaluate(expression)) return true
    } catch {
      /* 页面还没就绪 */
    }
    await sleep(100)
  }
  return false
}

const PAGE_STATE_EXPR = `(() => {
  const text = sel => (document.querySelector(sel) || {}).textContent || '';
  const rows = [...document.querySelectorAll('#routeTable .route-row:not(.route-th)')];
  const rect = el => el ? el.getBoundingClientRect() : null;
  const overview = document.getElementById('routeCard');
  return {
    page: (() => { const active = document.querySelector('.nav-item.active[data-page]'); return active ? active.getAttribute('data-page') : ''; })(),
    rowCount: rows.length,
    rows: rows.map(row => {
      const select = row.querySelector('.route-select');
      const button = row.querySelector('.route-test');
      return {
        name: row.getAttribute('data-device'),
        actual: (row.querySelector('.route-actual') || {}).textContent || '',
        reason: (row.querySelector('.route-reason') || {}).textContent || '',
        reasonTone: (row.querySelector('.route-reason') || {}).getAttribute ? row.querySelector('.route-reason').getAttribute('data-tone') : null,
        selectDisabled: !!(select && select.disabled),
        selectValue: select ? select.value : null,
        options: select ? [...select.options].map(o => o.value) : [],
        testDisabled: !!(button && button.disabled),
        overflow: row.scrollWidth - row.clientWidth
      };
    }),
    global: (() => {
      const select = document.getElementById('routeDefault');
      return select ? { value: select.value, disabled: select.disabled, options: [...select.options].map(o => o.value) } : null;
    })(),
    hint: text('#routeHint'),
    hintShort: text('#routeHint').slice(0, 120),
    cardVisible: !!overview && !overview.hidden && rect(overview).width > 0,
    cardWidth: overview ? Math.round(rect(overview).width) : 0,
    reasonWhiteSpace: (() => {
      const el = document.querySelector('#routeTable .route-row:not(.route-th) .route-reason');
      return el ? getComputedStyle(el).whiteSpace : '';
    })(),
    layout: {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      overflow: document.documentElement.scrollWidth - window.innerWidth
    },
    bootLog: (window.__panelBootLog || []).slice(),
    errors: (window.__panelErrors || []).slice(-5)
  };
})()`

async function main() {
  if (!EDGE) throw new Error('找不到 msedge.exe')
  if (!existsSync(PAGE_FILE)) throw new Error('找不到页面文件')
  await mkdir(OUT_DIR, { recursive: true })
  const profileDir = path.join(os.tmpdir(), 'edge-cdp-panel-route-' + Date.now())
  await mkdir(profileDir, { recursive: true })
  const site = await startFixtureServer()
  const port = await pickPort(9360)
  let child = null
  let browser = null
  const report = { page: 'public/index.html', generatedAt: new Date().toISOString(), checks: [], views: {}, posts: [], screenshots: [], ok: false }
  try {
    child = await launchEdge(port, profileDir)
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    const pageTarget = list.find(t => t.type === 'page')
    if (!pageTarget) throw new Error('no page target')
    browser = connect(pageTarget.webSocketDebuggerUrl)
    await browser.opened
    await browser.send('Page.enable')
    await browser.send('Runtime.enable')
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.__panelErrors=[];' +
        "addEventListener('error',e=>{try{window.__panelErrors.push('error: '+String(e.message||e))}catch(_){}});" +
        "addEventListener('unhandledrejection',e=>{try{window.__panelErrors.push('rejection: '+String(e.reason))}catch(_){}});",
    })
    const evaluate = async expression => {
      const result = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails))
      return result.result ? result.result.value : undefined
    }
    const setViewport = (width, height) => browser.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    })
    const screenshot = async name => {
      const dims = await evaluate('({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })')
      const clip = { x: 0, y: 0, width: Math.max(1, dims.w), height: Math.max(1, dims.h), scale: 1 }
      const png = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true, clip })
      await writeFile(path.join(OUT_DIR, name), Buffer.from(png.data, 'base64'))
      report.screenshots.push({ file: 'tools/shots/' + name, width: dims.w, height: dims.h })
      return { file: name, width: dims.w, height: dims.h }
    }

    await setViewport(1440, 1000)
    const loaded = browser.once('Page.loadEventFired', 25_000)
    await browser.send('Page.navigate', { url: site.pageUrl })
    await loaded
    // 等页面脚本把路线快照渲染出来
    const rendered = await waitFor(evaluate, "document.querySelectorAll('#routeTable .route-row:not(.route-th)').length > 0", 10_000)
    // 切到设置页（导航按钮点击）
    await evaluate("(() => { const btn = document.querySelector('.nav-item[data-page=\\\"settings\\\"]'); if (btn) btn.click(); return true; })()")
    await sleep(300)
    const view = await evaluate(PAGE_STATE_EXPR)
    report.views['1440'] = view

    check('切到设置页且「网络路线」卡片可见', rendered && view.page === 'settings' && view.cardVisible, 'page=' + view.page + ' cardWidth=' + view.cardWidth)
    check('表格行数 = 设备数（fixture 4 台 → 4 行）', view.rowCount === 4 && view.rows.map(r => r.name).join(',') === 'server,cloud,mcloud,s5',
      'rows=' + view.rowCount + ' [' + view.rows.map(r => r.name).join(',') + ']')
    check('托管设备下拉可改、外部设备（s5）下拉与「测试」禁用', (() => {
      const server = view.rows.find(r => r.name === 'server') || {}
      const s5 = view.rows.find(r => r.name === 's5') || {}
      return server.selectDisabled === false && server.testDisabled === false && s5.selectDisabled === true && s5.testDisabled === true
    })(), JSON.stringify(view.rows.map(r => [r.name, r.selectDisabled, r.testDisabled])))
    check('实际路线/延迟/最近失败原因来自快照（含 12ms、降级原因）',
      view.rows.some(r => r.actual.includes('12 ms')) && view.rows.some(r => r.reason.includes('ssh 不可用')),
      JSON.stringify(view.rows.map(r => [r.name, r.actual, r.reason.slice(0, 24)])))
    check('提示行写明数据路由与载波状态（api/butler/route · 载波 运行中）',
      view.hint.includes('api/butler/route') && view.hint.includes('载波 运行中'), view.hintShort)
    const shot1440 = await screenshot('shot-route-01-settings-1440.png')

    // 1000 档（主人真机 ~999 CSS 宽）：必须无溢出（先截图，保持干净初始态，不带 toast）
    await setViewport(1000, 1000)
    await sleep(250)
    const view1000 = await evaluate(PAGE_STATE_EXPR)
    report.views['1000'] = view1000
    check('1000 档无横向溢出（真机 ~999 宽）', view1000.layout.overflow <= 0 && view1000.rows.every(r => r.overflow <= 1),
      'cardWidth=' + view1000.cardWidth + ' docOverflow=' + view1000.layout.overflow)
    const shot1000 = await screenshot('shot-route-02-settings-1000.png')

    // 820 档：两行布局（理由列独占一行）+ 无溢出
    await setViewport(820, 1000)
    await sleep(250)
    const view820 = await evaluate(PAGE_STATE_EXPR)
    report.views['820'] = view820
    check('820 档无横向溢出', view820.layout.overflow <= 0 && view820.rows.every(r => r.overflow <= 1),
      'cardWidth=' + view820.cardWidth + ' docOverflow=' + view820.layout.overflow + ' scrollWidth=' + view820.layout.scrollWidth)
    check('820 档走两行布局（理由列 white-space:normal，不被截成一条）',
      view820.reasonWhiteSpace === 'normal', 'whiteSpace=' + view820.reasonWhiteSpace)
    const shot820 = await screenshot('shot-route-03-settings-820.png')

    // 回到 1440，做真实交互：行内下拉改成 iroh → 应真的 POST（带注入 token；body 只含偏好）
    await setViewport(1440, 1000)
    await sleep(250)
    await evaluate("(() => { const s = document.querySelector('.route-select[data-device=\\\"server\\\"]'); s.value = 'iroh'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()")
    const posted = await waitFor(evaluate, "document.querySelector('.route-row[data-device=\\\"server\\\"] .route-reason').textContent.includes('已生效')", 10_000)
    const post = site.state.posts[0] || {}
    report.posts = site.state.posts.map(item => ({ body: item.body, hasToken: typeof item.headers['x-butler-write-token'] === 'string' }))
    check('行内下拉真的 POST api/butler/route（同源、带注入 token、body 只含偏好）',
      site.state.posts.length >= 1 && post.body && post.body.devices && post.body.devices.server && post.body.devices.server.mode === 'iroh' &&
      post.headers['x-butler-write-token'] === INJECTED_TOKEN,
      JSON.stringify(post.body) + ' token=' + (post.headers['x-butler-write-token'] === INJECTED_TOKEN ? 'ok' : 'missing'))
    const view1440After = await evaluate(PAGE_STATE_EXPR)
    report.views['1440-after-save'] = view1440After
    const serverRow = view1440After.rows.find(r => r.name === 'server') || {}
    check('POST 后「测试」轮询把实际路线异步变更写成「已生效」（不假装即时）',
      posted && serverRow.reason.includes('已生效') && serverRow.reasonTone === 'ok',
      'reason=' + String(serverRow.reason || '').slice(0, 40))
    check('1440 档无横向溢出（保存后同布局）', view1440After.layout.overflow <= 0 && view1440After.rows.every(r => r.overflow <= 1),
      'docOverflow=' + view1440After.layout.overflow + ' rows=' + view1440After.rows.map(r => r.overflow).join(','))

    check('页面初始化无 route 相关未捕获异常（bootLog 里 initRouteSettings/renderRoute ok）',
      view.bootLog.includes('initRouteSettings:ok') && view.bootLog.includes('renderRoute:ok') &&
      !((view.errors || []).some(text => /route|Route/.test(String(text)))),
      'boot=' + view.bootLog.filter(x => /Route|route/.test(x)).join(',') + ' errors=' + JSON.stringify(view.errors))

    report.checks = checks
    report.ok = checks.every(c => c.ok)
    report.views.summary = { shot1440, shot1000, shot820 }
  } finally {
    try { if (browser) browser.ws.close() } catch { /* ignore */ }
    try { if (child) child.kill() } catch { /* ignore */ }
    try { await site.close() } catch { /* ignore */ }
    try { await rm(profileDir, { recursive: true, force: true }) } catch { /* Edge 可能还占着文件，无害 */ }
  }
  await writeFile(path.join(OUT_DIR, 'cdp-route-report.json'), JSON.stringify(report, null, 2), 'utf8')
  const failed = checks.filter(c => !c.ok)
  process.stdout.write('\nresult: ' + (failed.length === 0 ? 'PASS' : 'FAIL') + ' (' + (checks.length - failed.length) + '/' + checks.length + ')\n')
  process.stdout.write('screenshots: ' + report.screenshots.map(s => s.file + ' ' + s.width + 'x' + s.height).join(' | ') + '\n')
  process.exit(failed.length === 0 ? 0 : 1)
}

main().catch(error => {
  process.stdout.write('FAIL harness: ' + String((error && error.stack) || error) + '\n')
  process.exit(1)
})
