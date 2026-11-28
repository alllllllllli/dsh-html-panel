#!/usr/bin/env node
/**
 * tools/diag-selftest.mjs —— 验证「页面写 localStorage 诊断 → tools/diag-export.mjs 落盘」这条真机通道。
 *
 * 做法：用**持久化 profile** 的 headless Edge（模拟 Electron 的 user-data-dir）打开同源面板页，
 * 等页面自己的 3s/8s/25s 诊断上报写进 localStorage["dshhp:diag"]，正常关掉浏览器（Browser.close
 * 让 LevelDB 落盘），再用 diag-export.mjs --profile <该 profile> --out <临时文件> 导出，
 * 断言导出文件里有 boot 记录、字段齐全、不含 token。
 *
 * 用法：node tools/diag-selftest.mjs [--base http://127.0.0.1:<port>]
 * 依赖：正在运行的 DSH（cookie 现签）+ msedge.exe（与 cdp-official.mjs 相同）。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { createHash, createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

const BASE = (process.env.DSH_GUI_URL || (() => {
  const at = process.argv.indexOf('--base')
  return at >= 0 ? process.argv[at + 1] : 'http://127.0.0.1:52158'
})()).replace(/\/+$/, '')
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => existsSync(p))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const checks = []
const check = (label, ok, detail) => { checks.push({ label, ok: !!ok, detail: detail === undefined ? '' : String(detail) }) }

async function mintCookie(base) {
  const authority = new URL(base).host
  const yaml = await readFile(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8')
  const block = /^ {2}client-connection\/browser-session:[ \t]*\r?\n((?: {4,}.*\r?\n)*)/m.exec(yaml)
  const secret = Buffer.from(/^\s*secret:[ \t]*([A-Za-z0-9_+/=-]+)/m.exec(block[1])[1], 'base64url')
  const b64u = buf => Buffer.from(buf).toString('base64url')
  const now = Date.now()
  const body = b64u(JSON.stringify({ version: 1, authority, issuedAt: now, expiresAt: now + 30 * 86400000 }))
  return { name: 'dsh-auth-' + b64u(createHash('sha256').update(authority).digest()), value: 'v1.' + body + '.' + b64u(createHmac('sha256', secret).update(body).digest()) }
}
async function pickPort(start) {
  for (let port = start; port < start + 30; port += 1) { try { await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(400) }); continue } catch { return port } }
  throw new Error('no free CDP port')
}
async function launch(port, profile) {
  const child = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--window-size=1440,1000', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' })
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    try { const info = await (await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(800) })).json(); if (info && info.webSocketDebuggerUrl) return child } catch { /* wait */ }
    await sleep(250)
  }
  throw new Error('Edge CDP did not come up')
}
function connect(url) {
  const ws = new WebSocket(url)
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', ev => { const m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result) } })
  const opened = new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
  const send = (method, params = {}) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })) })
  return { ws, opened, send }
}

const profile = path.join(os.tmpdir(), 'edge-diag-profile-' + Date.now())
const outFile = path.join(os.tmpdir(), 'dshhp-diag-selftest-' + Date.now() + '.log')
const port = await pickPort(9460)
let child = null
try {
  child = await launch(port, profile)
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  const target = list.find(t => t.type === 'page')
  const browser = connect(target.webSocketDebuggerUrl)
  await browser.opened
  await browser.send('Page.enable'); await browser.send('Runtime.enable'); await browser.send('Network.enable')
  const cookie = await mintCookie(BASE)
  await browser.send('Network.setCookie', { name: cookie.name, value: cookie.value, url: BASE + '/', path: '/', httpOnly: true, sameSite: 'Strict', expires: Math.floor((Date.now() + 30 * 86400000) / 1000) })
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await browser.send('Page.navigate', { url: BASE + '/dsh-html-panel/index.html' })
  // 等页面自己往 localStorage 写诊断（3s/8s 两拍足够）
  await sleep(11000)
  const probe = await (async () => {
    const r = await browser.send('Runtime.evaluate', {
      expression: `(() => { try { const list = JSON.parse(localStorage.getItem('dshhp:diag') || '[]'); return { count: list.length, last: list[list.length - 1] || null, hasLast: !!localStorage.getItem('dshhp:diag:last') }; } catch (error) { return { count: -1, error: String(error) } } })()`,
      returnByValue: true
    })
    return r.result ? r.result.value : null
  })()
  check('页面写了 localStorage["dshhp:diag"]（至少 1 条）', probe && probe.count >= 1, JSON.stringify({ count: probe && probe.count, tag: probe && probe.last && probe.last.tag }))
  check('诊断记录含 origin / frameSrc / frame.composerRect / inputs',
    !!(probe && probe.last && probe.last.origin && probe.last.frameSrc && probe.last.frame &&
      probe.last.frame.composerRect && typeof probe.last.inputs === 'number'),
    JSON.stringify(probe && probe.last ? Object.keys(probe.last) : null))
  check('诊断记录不含 token（脱敏）', !JSON.stringify(probe && probe.last || {}).toLowerCase().includes('token'))
  // 真机场景是「DSH 还开着、我们离线读它的 LevelDB 日志」：所以这里**不优雅关闭**浏览器
  // （优雅 Browser.close 会触发 LevelDB 压缩成 .ldb，值被 Snappy 压掉，明文扫不到），
  // 直接杀进程，让最近写入留在未压缩的 *.log 里 —— 与真机 app 正在运行时的状态一致。
  try { if (child) child.kill() } catch { /* ignore */ }
  child = null
  await sleep(2500)
  // 用导出工具从持久 profile 的 Local Storage/leveldb 读出并落盘
  const exporter = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'diag-export.mjs')
  const run = spawn(process.execPath, [exporter, '--profile', profile, '--out', outFile], { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  run.stdout.on('data', chunk => { stdout += String(chunk) })
  const code = await new Promise(resolve => run.on('exit', resolve))
  check('diag-export.mjs 能从持久 profile 导出（exit 0）', code === 0, 'exit=' + code + ' ' + stdout.trim().split('\n').slice(-2).join(' / '))
  const exported = existsSync(outFile) ? await readFile(outFile, 'utf8') : ''
  check('导出落盘文件含 boot 诊断行', /"tag":"boot\+\d+"/.test(exported), exported.split('\n').filter(Boolean).length + ' 行')
  check('导出落盘文件含 mode/inputs 字段（真机现场可读）', /"mode":/.test(exported) && /"inputs":/.test(exported))
  // 临时 profile 删不掉也没关系（Edge 的 crashpad 可能还占文件），不影响结论。
  try { await rm(profile, { recursive: true, force: true }) } catch { /* ignore */ }
} finally {
  try { if (child) child.kill() } catch { /* ignore */ }
}
const failed = checks.filter(item => !item.ok)
for (const item of checks) process.stdout.write((item.ok ? 'PASS ' : 'FAIL ') + item.label + (item.detail ? '  ' + item.detail : '') + '\n')
process.stdout.write('\ndiag-selftest: ' + (failed.length === 0 ? 'PASS' : 'FAIL') + ' (' + (checks.length - failed.length) + '/' + checks.length + ')  导出样例：' + outFile + '\n')
process.exit(failed.length === 0 ? 0 : 1)
