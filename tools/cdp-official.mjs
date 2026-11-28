#!/usr/bin/env node
/**
 * tools/cdp-official.mjs —— 1.2.0 中栏「同源 iframe 官方会话视图 + CSS 去壳」真浏览器验证。
 *
 * 用法（插件根目录）:
 *   node tools/cdp-official.mjs [--base http://127.0.0.1:<port>]
 * 也认环境变量 DSH_GUI_URL；默认从 ~/.dsh/mobile-access/setup.json 的 upstreamOrigin 自动发现。
 *
 * 为什么必须是真环境：iframe 加载的是**正在运行的 DSH Web GUI 的 "/"**，同源 + 认证 cookie
 * 缺一个都测不了。脚本自己按 ~/.dsh/.credentials.yaml 的 browser-session secret 现签一个
 * cookie（只用于 headless Edge 临时 profile，值不打印、不落盘），产品里不需要这一步。
 *
 * 场景：
 *   1. live        官方 iframe 出现官方骨架；去壳样式 #dshhp-shell-css 注入；侧栏列 display:none；
 *                  drift>0 且中栏宽度 ≈ iframe 视口全宽（margin-left 负值 + width calc(100% + drift)）；
 *                  自绘 thread 隐藏、官方 composer 在、自绘 composer 隐藏、tag=官方视图。
 *   2. switch      选一个别的会话 → 写 localStorage["dsh.sessions.current"] + 重载 → 官方标题校验通过；
 *                  绑定条/共享键都落到目标会话；没有出现「切换未确认」。
 *   3. cleanup     切到「任务」页 → iframe 里样式/行内 margin/width/data 属性全部移除；回大管家自动补回。
 *   4. fallback    把 iframe 指到 about:blank（官方骨架永远不出现）→ 8 秒超时降级：
 *                  原因行可见、自绘对话流可见、自绘 composer 出现（此时它是唯一输入框）、tag 标降级。
 *                  点「重试官方视图」→ 恢复 live。
 *
 * 产物：tools/shots/shot-official-*.png 与 tools/shots/official-report.json。
 * 断言失败退出码 1；找不到正在运行的 DSH（页面上没有官方视图容器）时退出码 2 并说明原因。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash, createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'tools', 'shots')
const ROUTE = '/dsh-html-panel/index.html'
const args = process.argv.slice(2)
const argOf = (name, dflt) => {
  const at = args.indexOf('--' + name)
  return at >= 0 ? args[at + 1] : dflt
}
const sleep = ms => new Promise(done => setTimeout(done, ms))

/** 当前运行中的 DSH Web GUI origin：argv / 环境变量 / dsh-mobile 的 setup.json。 */
async function discoverBase() {
  const explicit = argOf('base') || process.env.DSH_GUI_URL
  if (explicit) return String(explicit).replace(/\/+$/, '')
  const setup = path.join(os.homedir(), '.dsh', 'mobile-access', 'setup.json')
  try {
    const parsed = JSON.parse(await readFile(setup, 'utf8'))
    if (parsed && typeof parsed.upstreamOrigin === 'string') return parsed.upstreamOrigin.replace(/\/+$/, '')
  } catch { /* 没装 dsh-mobile 就走下面的默认值 */ }
  return 'http://127.0.0.1:56791'
}

/** 现签一个 browser-session cookie（值不打印）。real DSH 的 cookie 由 launch token / 已存 secret 签发。 */
async function mintCookie(base) {
  const authority = new URL(base).host
  const creds = path.join(os.homedir(), '.dsh', '.credentials.yaml')
  const yaml = await readFile(creds, 'utf8')
  const block = /^ {2}client-connection\/browser-session:[ \t]*\r?\n((?: {4,}.*\r?\n)*)/m.exec(yaml)
  if (!block) throw new Error('credentials.yaml 里找不到 client-connection/browser-session 记录')
  const secretMatch = /^\s*secret:[ \t]*([A-Za-z0-9_+/=-]+)/m.exec(block[1])
  if (!secretMatch) throw new Error('browser-session 记录里找不到 secret 字段')
  const secret = Buffer.from(secretMatch[1], 'base64url')
  const b64u = buf => Buffer.from(buf).toString('base64url')
  const name = 'dsh-auth-' + b64u(createHash('sha256').update(authority).digest())
  const now = Date.now()
  const payload = { version: 1, authority, issuedAt: now, expiresAt: now + 30 * 86400000 }
  const body = b64u(JSON.stringify(payload))
  const sig = b64u(createHmac('sha256', secret).update(body).digest())
  return { name, value: 'v1.' + body + '.' + sig, authority }
}

/* ───────────────────────── 最小 CDP 客户端（同 cdp-continuity 的写法） ───────────────────────── */
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(candidate => existsSync(candidate))

async function pickPort(start) {
  for (let port = start; port < start + 30; port += 1) {
    try {
      await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(400) })
      continue
    } catch {
      return port
    }
  }
  throw new Error('no free CDP port')
}

async function launchEdge(port, profileDir) {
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
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profileDir,
    'about:blank'
  ], { stdio: 'ignore' })
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    try {
      const info = await (await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(800) })).json()
      if (info && info.webSocketDebuggerUrl) return child
    } catch { /* 还没起来 */ }
    await sleep(250)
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
      const slot = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) slot.reject(new Error('CDP ' + JSON.stringify(msg.error)))
      else slot.resolve(msg.result)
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
    ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
  })
  function send(method, params = {}) {
    const id = ++nextId
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  function on(method, fn) { handlers.set(method, [...(handlers.get(method) || []), fn]) }
  function once(method, timeout = 25000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting ' + method)), timeout)
      const fn = params => {
        clearTimeout(timer)
        handlers.set(method, (handlers.get(method) || []).filter(item => item !== fn))
        resolve(params)
      }
      on(method, fn)
    })
  }
  return { ws, opened, send, on, once }
}

/* ───────────────────────── 断言 / 报告 ───────────────────────── */
const report = { page: 'public/index.html', base: '', scenarios: [], checks: [], pageErrors: [], ok: false }
function check(label, ok, detail) {
  report.checks.push({ label, ok: !!ok, detail: detail === undefined ? '' : String(detail) })
}
function eq(label, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected)
  check(label, same, same ? '' : '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual))
}
function includes(label, actual, needle) {
  const text = String(actual === null || actual === undefined ? '' : actual)
  check(label, text.includes(needle), text.slice(0, 160))
}

/* 读「外层页面 + iframe 内部」一份综合视图；iframe 同源，直接 contentDocument 读。 */
const VIEW_EXPR = `(() => {
  const q = s => document.querySelector(s);
  const frame = document.getElementById('officialFrame');
  let d = null;
  try { d = frame ? frame.contentDocument : null } catch (error) { d = null }
  const shell = d ? d.querySelector('[class*="_frame"]') : null;
  const side = d ? d.querySelector('[class*="_sidebarCol"]') : null;
  const center = d ? d.querySelector('[class*="_centerCol"]') : null;
  const style = d ? d.getElementById('dshhp-shell-css') : null;
  const rect = center ? center.getBoundingClientRect() : null;
  const composer = document.getElementById('composerDock');
  const promptEl = document.getElementById('prompt');
  const note = document.getElementById('officialNote');
  const noteText = document.getElementById('officialNoteText');
  const tag = document.getElementById('viewModeTag');
  const pick = document.getElementById('sessionPick');
  const off = window.__dshhpOfficial;
  return {
    page: document.body.dataset.page,
    mode: off ? off.mode() : '',
    reason: off ? off.reason() : '',
    sessionId: off ? off.sessionId() : '',
    drift: off ? off.drift() : 0,
    visible: off ? off.visible() : false,
    hint: document.body.dataset.official || '',
    srcAttr: frame ? frame.getAttribute('src') : null,
    docTitle: d ? d.title : '',
    frameExists: !!shell,
    shellCss: style ? style.textContent.length : 0,
    hasEmbedAttr: !!(d && d.documentElement && d.documentElement.hasAttribute('data-dshhp-embed')),
    sideDisplay: side ? getComputedStyle(side).display : null,
    frameMargin: shell ? shell.style.marginLeft : '',
    frameWidth: shell ? shell.style.width : '',
    centerW: rect ? Math.round(rect.width) : null,
    centerLeft: rect ? Math.round(rect.left) : null,
    iframeW: d ? d.defaultView.innerWidth : null,
    officialComposer: !!(d && d.querySelector('[data-composer-input]')),
    officialComposerVisible: !!(d && d.querySelector('[data-composer-input]') && d.querySelector('[data-composer-input]').offsetParent !== null),
    composerRect: (() => {
      if (!d) return null;
      const el = d.querySelector('[data-composer-input]');
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { w: Math.round(rect.width), h: Math.round(rect.height), top: Math.round(rect.top), viewH: d.defaultView.innerHeight };
    })(),
    injectState: off ? off.injectState() : '',
    localDiag: (() => { try { const list = JSON.parse(localStorage.getItem('dshhp:diag') || '[]'); return { count: list.length, last: list[list.length - 1] || null }; } catch (error) { return { count: -1, last: null }; } })(),
    officialStats: !!(d && /tok\\/s|缓存命中|轮 .*步/.test(String((d.querySelector('[data-conversation-region="chat"]') || d.body || {}).textContent || ''))),
    frameAlive: !!document.getElementById('officialFrame'),
    officialHostHtml: (() => { const host = document.getElementById('officialView'); return host ? host.innerHTML.length : -1 })(),
    selfCheck: {
      origin: document.documentElement.getAttribute('data-dshhp-origin'),
      frameSrc: document.documentElement.getAttribute('data-dshhp-frame-src'),
      mode: document.documentElement.getAttribute('data-dshhp-official'),
      reason: document.documentElement.getAttribute('data-dshhp-official-reason'),
      inputs: document.documentElement.getAttribute('data-dshhp-inputs'),
      inject: document.documentElement.getAttribute('data-dshhp-inject')
    },
    pageOrigin: String(location.origin),
    officialViewWidth: (() => { const host = document.getElementById('officialView'); return host ? Math.round(host.getBoundingClientRect().width) : null })(),
    composerHidden: composer ? composer.hidden : null,
    promptVisible: promptEl ? promptEl.offsetParent !== null : null,
    visibleInputs: (() => {
      let count = 0;
      if (promptEl && promptEl.offsetParent !== null) count += 1;
      const offInput = d ? d.querySelector('[data-composer-input]') : null;
      if (offInput && offInput.offsetParent !== null) count += 1;
      return count;
    })(),
    threadHidden: document.getElementById('thread').hidden,
    officialViewHidden: document.getElementById('officialView').hidden,
    tag: tag ? tag.textContent : '',
    settingsVersion: (() => { const el = document.getElementById('setVersion'); return el ? el.textContent : '' })(),
    footerVersion: (() => { const el = document.getElementById('sfVer'); return el ? el.textContent : '' })(),
    noteHidden: note ? note.hidden : null,
    noteText: noteText ? noteText.textContent : '',
    pickValue: pick ? pick.value : null,
    sessionOptions: pick ? Array.prototype.map.call(pick.options, option => ({ v: option.value, t: option.textContent })) : [],
    sharedCurrent: (() => { try { return JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId || '' } catch (error) { return '' } })(),
    desiredSession: off ? off.desired() : '',
    convSessionShown: (() => {
      if (!d) return '';
      const nodes = d.querySelectorAll('[data-conversation-session]');
      for (let index = 0; index < nodes.length; index += 1) {
        const value = nodes[index].getAttribute('data-conversation-session');
        if (value) return value;
      }
      return '';
    })(),
    convText: (() => { if (!d) return ''; const region = d.querySelector('[data-conversation-region="chat"]'); return region ? String(region.textContent || '').replace(/\\s+/g, ' ').slice(0, 160) : ''; })(),
    alignState: off ? off.alignState() : '',
    panelErrors: window.__panelErrors || [],
    diag: (() => {
      if (!d) return null;
      const frameEl = d.querySelector('[class*="_frame"]');
      const frameRect = frameEl ? frameEl.getBoundingClientRect() : null;
      const cs = frameEl ? d.defaultView.getComputedStyle(frameEl) : null;
      const rectOf = el => { const r = el.getBoundingClientRect(); return { cls: String(el.className || '').slice(0, 48), display: d.defaultView.getComputedStyle(el).display, w: Math.round(r.width), left: Math.round(r.left), pos: d.defaultView.getComputedStyle(el).position }; };
      const sessionEl = d.querySelector('[data-conversation-session]');
      return {
        grid: cs ? cs.gridTemplateColumns : '',
        frameW: frameRect ? Math.round(frameRect.width) : null,
        frameLeft: frameRect ? Math.round(frameRect.left) : null,
        frameDisplay: cs ? cs.display : '',
        htmlClass: String(d.documentElement.className || '').slice(0, 120),
        bodyClass: String((d.body && d.body.className) || '').slice(0, 120),
        convSessionAttr: sessionEl ? String(sessionEl.getAttribute('data-conversation-session')) : '',
        convSessionText: sessionEl ? String(sessionEl.textContent || '').slice(0, 100) : '',
        children: frameEl ? Array.prototype.map.call(frameEl.children, rectOf).slice(0, 10) : [],
        titleEls: Array.prototype.map.call(d.querySelectorAll('title'), el => el.textContent).slice(0, 3)
      };
    })()
  };
})()`

async function main() {
  if (!EDGE) throw new Error('找不到 msedge.exe，无法做真浏览器验证')
  const base = await discoverBase()
  report.base = base
  const panelUrl = base + ROUTE

  // 先确认：DSH 在跑，且服务的是带官方视图容器的新页面（否则测的是旧副本）。
  let probeHtml = ''
  try {
    const res = await fetch(panelUrl, { signal: AbortSignal.timeout(5000) })
    probeHtml = await res.text()
    if (res.status !== 200) throw new Error('HTTP ' + res.status)
  } catch (error) {
    process.stdout.write('SKIP: 连不上正在运行的 DSH（' + panelUrl + '）：' + error.message + '\n')
    process.stdout.write('      启动 DSH 桌面端或传 --base http://127.0.0.1:<port> 后重跑。\n')
    process.exit(2)
  }
  if (!probeHtml.includes('id="officialView"') || !probeHtml.includes('officialCreateFrame')) {
    process.stdout.write('SKIP: 正在运行的 DSH 服务的是旧页面（没有 #officialView / 动态 iframe 生命周期）。\n' +
      '      把 public/index.html 同步到已装副本 ~/.dsh/profiles/desktop/node_modules/dsh-html-panel/public/ 后重跑。\n')
    process.exit(2)
  }

  const cookie = await mintCookie(base)
  process.stdout.write('base=' + base + '  cookie=' + cookie.name + '（值 ' + cookie.value.length + ' B，不打印）\n')

  await mkdir(OUT_DIR, { recursive: true })
  const profileDir = path.join(os.tmpdir(), 'edge-cdp-official-' + Date.now())
  const port = await pickPort(9390)
  let child = null
  let browser = null
  try {
    child = await launchEdge(port, profileDir)
    const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
    const target = list.find(item => item.type === 'page')
    if (!target) throw new Error('no page target')
    browser = connect(target.webSocketDebuggerUrl)
    await browser.opened
    await browser.send('Page.enable')
    await browser.send('Runtime.enable')
    await browser.send('Network.enable')
    await browser.send('Log.enable')
    await browser.send('Network.setCookie', {
      name: cookie.name,
      value: cookie.value,
      url: base + '/',
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      expires: Math.floor((Date.now() + 30 * 86400000) / 1000)
    })
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

    const evaluate = async expression => {
      const result = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(result.exceptionDetails).slice(0, 400))
      return result.result ? result.result.value : undefined
    }
    const readView = () => evaluate(VIEW_EXPR)
    const waitFor = async (expression, timeoutMs) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        try { if (await evaluate(expression)) return true } catch { /* 页面还没就绪 */ }
        await sleep(150)
      }
      return false
    }
    async function screenshot(name) {
      const png = await browser.send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, fromSurface: true,
        clip: { x: 0, y: 0, width: 1440, height: 1000, scale: 1 }
      })
      await writeFile(path.join(OUT_DIR, name), Buffer.from(png.data, 'base64'))
      report.scenarios[report.scenarios.length - 1].shot = 'tools/shots/' + name
    }

    /* ---------- 打开面板页，等官方视图 ready ---------- */
    const loaded = browser.once('Page.loadEventFired', 30000)
    await browser.send('Page.navigate', { url: panelUrl })
    await loaded
    const booted = await waitFor("document.body.dataset.page === 'butler'", 10000)
    check('面板页打开并初始化（body.dataset.page=butler）', booted)
    // loading 态（真机桌面壳里会持续到 fallback）也必须已有 1 个可见输入框。
    const loadingSamples = []
    for (let index = 0; index < 80; index += 1) {
      const sample = await evaluate(`(() => {
        const off = window.__dshhpOfficial;
        const prompt = document.getElementById('prompt');
        const composer = document.getElementById('composerDock');
        return {
          mode: off ? off.mode() : '',
          inputs: off ? off.inputs() : -1,
          composerHidden: composer ? composer.hidden : null,
          promptVisible: prompt ? prompt.getBoundingClientRect().width > 0 && prompt.offsetParent !== null : false
        };
      })()`)
      if (sample && sample.mode === 'loading') loadingSamples.push(sample)
      if (sample && sample.mode === 'live') break
      await sleep(120)
    }
    check('loading 态：可见输入框数 ≥1（自绘 composer 不许消失）',
      loadingSamples.length > 0 && loadingSamples.every(sample => sample.inputs >= 1 && sample.composerHidden === false),
      '采样 ' + loadingSamples.length + ' 次：' + JSON.stringify(loadingSamples[0] || null))
    const live = await waitFor("window.__dshhpOfficial && window.__dshhpOfficial.mode() === 'live'", 25000)
    check('官方 iframe 在 25 秒内就绪（mode=live）', live)
    // 真机返工点：全新 profile 第一次加载时官方 "/" 会先停在欢迎页（选择工作区）。
    // 页面必须自己「写 localStorage[dsh.sessions.current] → 重载 → 用 data-conversation-session 校验」。
    const aligned = await waitFor(`(() => {
      const off = window.__dshhpOfficial;
      if (!off || !off.desired || !off.convSession) return false;
      const desired = off.desired();
      const shown = off.convSession();
      return desired !== '' && shown === desired && off.alignState() === 'done';
    })()`, 45000)
    check('首次加载自动定位到绑定会话（官方欢迎页会自动重载到目标会话）', aligned)
    // 官方视图刚显示 / 对齐重载后 iframe 视口才稳定，去壳 drift 要等一帧（页面自己会补 80/400/1400ms）。
    await sleep(900)
    let view = await readView()

    /* ---------- 场景 1：live + 去壳 + 首次自动定位 ---------- */
    report.scenarios.push({ name: 'official-live-shell-hidden', viewport: [1440, 1000], view })
    eq('视图：当前在大管家页', view.page, 'butler')
    eq('视图：模式 live', view.mode, 'live')
    eq('视图：加载时没有降级原因', view.noteHidden, true)
    check('iframe：src 由相对 "/" 解析成同源根路径', String(view.srcAttr) === view.pageOrigin + '/' || String(view.srcAttr) === '/',
      String(view.srcAttr))
    check('iframe：官方骨架出现（[class*="_frame"]）', view.frameExists === true, JSON.stringify({ frame: view.frameExists, title: view.docTitle }))
    check('iframe：官方文档有标题（不是空白/错误页）', typeof view.docTitle === 'string' && view.docTitle.length > 0, view.docTitle)
    check('首次加载：期望会话来自绑定/恢复（非空）', view.desiredSession !== '', view.desiredSession)
    eq('首次加载：官方 data-conversation-session = 我们写入的会话（不是欢迎页）',
      view.convSessionShown, view.desiredSession)
    check('首次加载：官方会话区有真实对话内容（欢迎页没有 data-conversation-session）',
      view.convText.length > 40, '会话区文本 ' + view.convText.length + ' 字：' + view.convText.slice(0, 60))
    check('去壳：注入唯一 id 的样式 #dshhp-shell-css', view.shellCss > 0, '样式长度 ' + view.shellCss)
    check('去壳：<html data-dshhp-embed> 标记在', view.hasEmbedAttr === true)
    eq('去壳：官方侧栏列已 display:none', view.sideDisplay, 'none')
    check('drift：从 gridTemplateColumns 实读到正宽度', view.drift > 0, view.drift + 'px')
    eq('drift：frame margin-left = -drift', view.frameMargin, '-' + view.drift + 'px')
    eq('drift：frame width = calc(100% + drift)', view.frameWidth, 'calc(100% + ' + view.drift + 'px)')
    check('中栏宽度 ≈ iframe 视口全宽（去壳后不留空档）',
      Number.isFinite(view.centerW) && Number.isFinite(view.iframeW) && view.centerW >= view.iframeW - 4,
      '中栏 ' + view.centerW + 'px / iframe 视口 ' + view.iframeW + 'px')
    check('中栏左边缘贴 0（空轨道被推到视口外）', view.centerLeft !== null && view.centerLeft <= 2, 'left=' + view.centerLeft)
    eq('官方会话页完整：官方底部输入栏在', view.officialComposerVisible, true)
    check('官方会话页完整：底部统计行（轮次/步数 · tok/s · 缓存命中）在', view.officialStats === true)
    eq('无双 composer：自绘 composer 隐藏', view.composerHidden, true)
    eq('无双 composer：自绘输入框不可见', view.promptVisible, false)
    eq('唯一输入入口：可见输入框恰好 1 个（官方那个）', view.visibleInputs, 1)
    check('官方输入栏 rect：有宽有高且在上半可视区（不是只剩 DOM）',
      !!view.composerRect && view.composerRect.w > 0 && view.composerRect.h > 0 &&
      view.composerRect.top >= 0 && view.composerRect.top < view.composerRect.viewH,
      JSON.stringify(view.composerRect))
    eq('去壳注入：未被 composer 保护回滚（inject=on）', view.selfCheck.inject, 'on')
    check('诊断：localStorage["dshhp:diag"] 已有 boot 记录（真机可离线导出）',
      view.localDiag.count >= 1 && !!view.localDiag.last && view.localDiag.last.mode === 'live',
      JSON.stringify({ count: view.localDiag.count, tag: view.localDiag.last && view.localDiag.last.tag }))
    check('诊断：记录含 origin/frameSrc/frame.composerRect/inputs 且无 token',
      !!view.localDiag.last && !!view.localDiag.last.origin && !!view.localDiag.last.frameSrc &&
      !!view.localDiag.last.frame && !!view.localDiag.last.frame.composerRect &&
      typeof view.localDiag.last.inputs === 'number' &&
      !JSON.stringify(view.localDiag.last).toLowerCase().includes('token'))
    eq('自检：data-dshhp-inputs 同步为 1', view.selfCheck.inputs, '1')
    eq('自检：data-dshhp-origin = location.origin', view.selfCheck.origin, view.pageOrigin)
    check('自检：data-dshhp-frame-src 与页面同源且指向根路径',
      String(view.selfCheck.frameSrc).startsWith(view.pageOrigin) && /\/$/.test(String(view.selfCheck.frameSrc)),
      view.selfCheck.frameSrc)
    eq('自检：data-dshhp-official = live', view.selfCheck.mode, 'live')
    eq('中栏：自绘对话流隐藏', view.threadHidden, true)
    eq('中栏：官方视图容器可见', view.officialViewHidden, false)
    eq('绑定条：视图 tag = 官方视图', view.tag, '官方视图')
    eq('版本：设置页显示 1.2.0', view.settingsVersion, '1.2.0')
    includes('版本：页脚显示 v1.2.0', view.footerVersion, 'v1.2.0')
    eq('页面无 JS 报错（live 场景）', view.panelErrors, [])
    await screenshot('shot-official-01-shell-hidden-1440.png')
    /* ---------- 场景 2：切会话（写 localStorage + 重载 + 官方会话区校验） ---------- */
    const current = view.sessionId || view.sharedCurrent
    const candidates = (view.sessionOptions || []).filter(option => option.v && option.v !== current)
    if (candidates.length === 0) {
      check('切会话：会话清单里存在第二个会话可切', false,
        'options=' + JSON.stringify((view.sessionOptions || []).map(o => o.v)))
    } else {
      const target = candidates[0].v
      // 真相源：官方会话区的 data-conversation-session（比文档标题早，标题要等会话数据加载完才变）。
      const OFFICIAL_SESSION_EXPR = `(() => {
        const d = document.getElementById('officialFrame').contentDocument;
        if (!d) return '';
        const nodes = d.querySelectorAll('[data-conversation-session]');
        for (let index = 0; index < nodes.length; index += 1) {
          const value = nodes[index].getAttribute('data-conversation-session');
          if (value) return value;
        }
        return '';
      })()`
      await evaluate(`(() => {
        const pick = document.getElementById('sessionPick');
        pick.value = ${JSON.stringify(target)};
        pick.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      const switched = await waitFor(`(${OFFICIAL_SESSION_EXPR}) === ${JSON.stringify(target)}`, 25000)
      check('切会话：官方会话区 data-conversation-session 切到目标（不只是写了 localStorage）', switched,
        'target=' + target + '；清单项=' + candidates[0].t)
      await sleep(1400)
      view = await readView()
      report.scenarios.push({ name: 'official-session-switched', viewport: [1440, 1000], view })
      eq('切会话：官方视图记录的会话 = 目标', view.sessionId, target)
      eq('切会话：共享 localStorage["dsh.sessions.current"] = 目标', view.sharedCurrent, target)
      eq('切会话：绑定条选择器落回目标会话', view.pickValue, target)
      eq('切会话：没有「切换未确认」提示（官方会话区校验通过）', view.noteHidden, true)
      eq('切会话：视图仍是 live（没有降级）', view.mode, 'live')
      check('切会话：重载后去壳样式仍然生效', view.shellCss > 0, '样式长度 ' + view.shellCss)
      await screenshot('shot-official-02-session-switched-1440.png')
    }

    /* ---------- 场景 3：离开页面 → 真正销毁 iframe；回来 → 重建并自动重新定位绑定会话 ---------- */
    await evaluate("document.querySelector('.nav-item[data-page=\"tasks\"]').click(); true")
    const onTasks = await waitFor("document.body.dataset.page === 'tasks'", 5000)
    check('销毁：切到任务页成功', onTasks)
    await sleep(300)
    const gone = await evaluate(`(() => ({
      alive: window.__dshhpOfficial.frameAlive(),
      hasFrame: !!document.querySelector('#officialView iframe'),
      mode: window.__dshhpOfficial.mode(),
      hostHtml: document.getElementById('officialView').innerHTML.length
    }))()`)
    eq('销毁：离开大管家页后 iframe 元素真移除（不是 display:none / about:blank）', gone.hasFrame, false)
    eq('销毁：官方视图 frameAlive=false', gone.alive, false)
    eq('销毁：官方视图容器清空（无残留官方文档/样式）', gone.hostHtml, 0)
    eq('销毁：模式切到 idle（不是降级）', gone.mode, 'idle')
    await evaluate("document.querySelector('.nav-item[data-page=\"butler\"]').click(); true")
    const rebuilt = await waitFor(`(() => {
      const off = window.__dshhpOfficial;
      return !!off && off.frameAlive() && off.mode() === 'live' && off.convSession() === off.desired() && off.alignState() === 'done';
    })()`, 45000)
    check('重建：回到大管家自动重建 iframe 并重新定位到绑定会话', rebuilt)
    await sleep(800)
    const re = await readView()
    eq('重建：iframe 元素重新出现', re.frameAlive, true)
    check('重建：官方会话区重新指向绑定会话', re.convSessionShown === re.desiredSession && re.desiredSession !== '',
      re.convSessionShown)
    check('重建：去壳样式重新注入', re.shellCss > 0, '样式长度 ' + re.shellCss)
    eq('重建：官方底部输入栏重新出现', re.officialComposerVisible, true)
    eq('重建：唯一输入入口仍恰好 1 个', re.visibleInputs, 1)

    /* ---------- 场景 3b：切到轨迹 tab → 销毁；切回对话 → 重建 ---------- */
    await evaluate("document.getElementById('tab-trajectory').click(); true")
    const trajOn = await waitFor("document.getElementById('traceTrajectory') && document.getElementById('traceTrajectory').hidden === false", 5000)
    check('销毁：切到轨迹 tab 成功', trajOn)
    await sleep(300)
    const trajGone = await evaluate("!!document.querySelector('#officialView iframe')")
    eq('销毁：轨迹 tab 下 iframe 元素真移除', trajGone, false)
    await evaluate("document.getElementById('tab-dialogue').click(); true")
    const backTab = await waitFor(`(() => {
      const off = window.__dshhpOfficial;
      return !!off && off.frameAlive() && off.mode() === 'live';
    })()`, 45000)
    check('重建：切回对话 tab 自动重建并恢复 live', backTab)
    await sleep(700)

    /* ---------- 场景 4：官方视图不可用 → 8 秒降级 → 重试恢复 ---------- */
    await evaluate("document.getElementById('officialFrame').src = 'about:blank'; true")
    const fellBack = await waitFor("window.__dshhpOfficial && window.__dshhpOfficial.mode() === 'fallback'", 15000)
    check('降级：官方骨架不出现时 8 秒超时回退（mode=fallback）', fellBack)
    view = await readView()
    report.scenarios.push({ name: 'official-fallback', viewport: [1440, 1000], view })
    eq('降级：状态行可见', view.noteHidden, false)
    includes('降级：状态行写明原因（未就绪）', view.noteText, '未就绪')
    eq('降级：自绘对话流重新出现', view.threadHidden, false)
    eq('降级：官方视图容器隐藏（不白屏）', view.officialViewHidden, true)
    eq('降级：自绘 composer 恢复（此时页面上唯一输入框）', view.composerHidden, false)
    includes('降级：视图 tag 标降级', view.tag, '降级')
    eq('降级：降级时不存在第二个 composer（iframe 已销毁 / 空白）', view.officialComposerVisible, false)
    eq('降级：降级时 iframe 元素已移除（不留后台客户端）', view.frameAlive, false)
    eq('降级：唯一输入入口恰好 1 个（自绘 composer）', view.visibleInputs, 1)
    await screenshot('shot-official-03-fallback-1440.png')

    await evaluate("document.getElementById('officialRetry').click(); true")
    const recovered = await waitFor("window.__dshhpOfficial && window.__dshhpOfficial.mode() === 'live'", 25000)
    check('重试：点「重试官方视图」恢复 live', recovered)
    // 重建后官方视图要等一帧才注入去壳样式（页面自己补 80/400/1400ms），这里等一下再读。
    await sleep(1600)
    view = await readView()
    check('重试：恢复后去壳样式重新注入', view.shellCss > 0, '样式长度 ' + view.shellCss)
    eq('重试：恢复后自绘 composer 再次隐藏（无双 composer）', view.composerHidden, true)
    eq('重试：恢复后官方底部输入栏在', view.officialComposerVisible, true)
    eq('重试：唯一输入入口恰好 1 个', view.visibleInputs, 1)
    /* ---------- 场景 5：宽度 / 高度回归（真机 CSS 宽 1292、主区 ~996、中栏 ~700-1000；窗口高约 826） ---------- */
    for (const [width, height] of [[1440, 1000], [1100, 1000], [960, 1000], [820, 1000], [1292, 826], [1292, 700]]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await browser.send('Page.navigate', { url: panelUrl })
      await sleep(2500)
      const alignedAtWidth = await waitFor(`(() => {
        const off = window.__dshhpOfficial;
        if (!off) return false;
        if (off.mode() === 'fallback') return true;
        return off.mode() === 'live' && off.desired() !== '' && off.convSession() === off.desired() && off.alignState() === 'done';
      })()`, 45000)
      await sleep(900)
      const narrow = await readView()
      const label = width + 'x' + height
      report.scenarios.push({ name: 'viewport-' + label, viewport: [width, height], view: narrow })
      check('视口 ' + label + '：官方视图就绪或如实降级（不卡加载态）',
        alignedAtWidth && (narrow.mode === 'live' || narrow.mode === 'fallback'),
        'mode=' + narrow.mode + ' · 官方 iframe 宽=' + (narrow.iframeW === null ? '无' : narrow.iframeW) +
        ' · 中栏宽=' + narrow.officialViewWidth + ' · note=' + String(narrow.noteText).slice(0, 50))
      eq('视口 ' + label + '：可见输入框恰好 1 个', narrow.visibleInputs, 1)
      if (narrow.mode === 'live') {
        eq('视口 ' + label + '：官方底部输入栏在（rect 有宽高）', narrow.officialComposerVisible, true)
        check('视口 ' + label + '：官方底部统计行在', narrow.officialStats === true)
      } else {
        eq('视口 ' + label + '：降级时自绘 composer 可见', narrow.composerHidden, false)
        eq('视口 ' + label + '：降级时自绘输入框真的可见', narrow.promptVisible, true)
      }
      if (width === 960 && height === 1000) await screenshot('shot-official-04-narrow-960.png')
      if (width === 1292 && height === 826) await screenshot('shot-official-05-real-window-1292.png')
    }

    /* ---------- 协议判定 + 自绘 Markdown ---------- */
    const protocolProbe = await evaluate(`(() => {
      const off = window.__dshhpOfficial;
      return {
        http: off.protocolSupported('http:'),
        https: off.protocolSupported('https:'),
        dshApp: off.protocolSupported('dsh-app:'),
        current: off.protocolSupportsIframe()
      };
    })()`)
    eq('协议判定：http/https 支持 iframe、dsh-app: 不支持（桌面壳直接走自绘）',
      protocolProbe, { http: true, https: true, dshApp: false, current: true })
    const markdownProbe = await evaluate(`(() => {
      const md = window.__dshhpMarkdown;
      return {
        evil: md('<img src=x onerror=alert(1)> **粗体**'),
        rich: md('# 标题\\n\\n- 一\\n- 二\\n\\n> 引用\\n\\n\`\`\`js\\nconst a = 1 < 2;\\n\`\`\`\\n\\n**b** *i* \`code\` [链](https://example.com/x)')
      };
    })()`)
    check('Markdown：先转义再解析（<img onerror> 被转义成文本，粗体正常渲染）',
      markdownProbe.evil.includes('&lt;img') && markdownProbe.evil.includes('<strong>粗体</strong>') && !markdownProbe.evil.includes('<img'),
      markdownProbe.evil)
    check('Markdown：标题/列表/引用/围栏代码/粗斜体/行内 code/链接都能渲染',
      markdownProbe.rich.includes('md-h1') && markdownProbe.rich.includes('<ul>') &&
      markdownProbe.rich.includes('md-quote') && markdownProbe.rich.includes('md-code') &&
      markdownProbe.rich.includes('<strong>') && markdownProbe.rich.includes('<em>') &&
      markdownProbe.rich.includes('<code class="code">') && markdownProbe.rich.includes('example.com'),
      markdownProbe.rich.slice(0, 200))
    check('诊断：记录带 protocolSupported/topLevel/hasBootGlobal 字段',
      !!view.localDiag.last && typeof view.localDiag.last.protocolSupported === 'boolean' &&
      view.localDiag.last.protocolSupported === true && typeof view.localDiag.last.topLevel === 'boolean' &&
      typeof view.localDiag.last.hasBootGlobal === 'boolean',
      JSON.stringify(view.localDiag.last ? {
        protocolSupported: view.localDiag.last.protocolSupported,
        topLevel: view.localDiag.last.topLevel,
        hasBootGlobal: view.localDiag.last.hasBootGlobal,
        hasDshDesktopBoot: view.localDiag.last.hasDshDesktopBoot
      } : null))

    eq('整轮：页面无 JS 报错', view.panelErrors, [])

    report.pageErrors = view.panelErrors || []
  } finally {
    try { if (browser) browser.ws.close() } catch { /* 关了就算了 */ }
    try { if (child) child.kill() } catch { /* 同上 */ }
  }

  const failed = report.checks.filter(item => !item.ok)
  report.ok = failed.length === 0
  await writeFile(path.join(OUT_DIR, 'official-report.json'), JSON.stringify(report, null, 2), 'utf8')
  process.stdout.write('\n== cdp-official: ' + base + ' ==\n')
  for (const item of report.checks) {
    process.stdout.write((item.ok ? 'PASS ' : 'FAIL ') + item.label + (item.detail ? '  ' + item.detail : '') + '\n')
  }
  process.stdout.write('\nresult: ' + (report.ok ? 'PASS' : 'FAIL') + ' (' +
    (report.checks.length - failed.length) + '/' + report.checks.length + ')  报告：tools/shots/official-report.json\n')
  process.exit(report.ok ? 0 : 1)
}

main().catch(error => {
  process.stdout.write('ERROR: ' + String((error && error.stack) || error) + '\n')
  process.exit(1)
})
