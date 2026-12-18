#!/usr/bin/env node
/**
 * tools/check-page.mjs —— `public/index.html`（大管家 0.7.0 = M0+M1 只读驾驶舱）的静态自检。
 *
 * 用法: node tools/check-page.mjs [页面文件] [--json <输出文件>]
 *       默认页面是本包的 public/index.html。
 *
 * 覆盖：
 *   - 页面壳 public/index.html + 同源静态资源 public/index.css · public/index.js（UTF-8 无 BOM / DOCTYPE / charset / lang）；
 *   - **零外部引用**（无 http(s)://、无外链 <link>/<script>/图片、无 XHR/WS；只允许同源相对 index.css / index.js；href 只有站内锚点）；
 *   - 同源只读路由：api/cluster · api/board · api/host · api/tiers · api/alerts ·
 *     api/butler/sessions · api/butler/dialog；写动作只 POST api/action；
 *   - 标签基本闭合 / HTML 不内联 <style>、内联脚本仅诊断+注入配置两段、主程序走 index.js /
 *     CSS 花括号配平 / JS 可解析且 'use strict'；
 *   - 改名：标题、品牌、导航都叫「大管家」，页面不再出现「HTML 面板」这个入口名；
 *   - V7 三栏结构与 DSH token（选中态是 DSH 真实灰底，不是绿色）；
 *   - 五页导航（大管家/任务/集群/记忆/设置）；
 *   - 0.7.0：中栏是**真实对话只读流**（api/butler/dialog + seq 去重 + 工具折叠卡 +
 *     思考折叠），**不再有示例对话**；0.8.0 起底部输入框在写通道可用时启用（只发专属会话，
 *     每次二次确认），不可用时禁用并写明原因；
 *   - 0.8.0：顶部三问条收成一行 36–44px 细状态条（默认摘要 + 健康/降级 chip；high 自动展开，
 *     展开后才是原三问三块）；专属会话 pinned 标签 + 领导预设标注 + 创建/重建按钮；
 *   - 1.2.0：中栏 = **同源 iframe 官方会话视图**（src="/"）+ CSS 去壳（唯一 id dshhp-shell-css，
 *     drift 从 gridTemplateColumns 实读 + 负 margin/加宽；离开页面或切轨迹 tab 移除注入）；
 *     会话切换 = 写 localStorage["dsh.sessions.current"] + 重载 iframe + 官方标题校验（失败说「切换未确认」）；
 *     8 秒超时/加载失败 → 回退自绘对话流并写明原因 + 可重试；页面上不允许出现第二个能发消息的输入框
 *     （自绘 composer 只在降级视图出现）；恢复层的滚动/未读语义按官方视图重新定义；
 *   - 0.7.0：右栏 T0–T3 状态来自 api/butler/sessions（sessionController.state），
 *     跨机节点标「只读」；M0 未加载时退回 api/tiers 并写明降级；
 *   - 右栏派活层级：T0–T3 chip、折叠/选中上级路径/tooltip/900 抽屉、降级 badge、节点文本 esc；
 *   - 共享板五态 / 事件流 / 板状态 badge / 数据过期横幅 / 30 秒轮询（隐藏页跳过）；
 *   - 动作真实通道（客户端 postMessage + 宿主动作路由）/ 四态回执 / 报告预览 / 重启禁用红线；
 *   - 0.6.0 TRAIL 告警：api/alerts 读取与降级回退、三问第一问「需要你 N 条」、告警卡字段、
 *     高低优先级分栏、任务卡告警标记与跳转、无告警文案；
 *   - 本机与待办（localStorage）能力不退化；MOCK 只作首次失败兜底且覆盖五态；
 *   - 页面 id 不重复、关键 id 齐全。
 * 检查项任一失败退出码 1。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const self = fileURLToPath(import.meta.url)
const defaultPage = resolve(dirname(self), '..', 'public', 'index.html')
const jsonIndex = args.indexOf('--json')
const jsonAt = jsonIndex >= 0 ? args[jsonIndex + 1] : null
const positional = args.filter((a, i) => !a.startsWith('--') && i !== jsonIndex + 1)
const target = positional[0] ?? defaultPage

const checks = []
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) })
}

const abs = resolve(target)
const pageDir = dirname(abs)
let markup = ''
let css = ''
let js = ''
try {
  const buf = await readFile(abs)
  check('页面文件存在且非空', buf.length > 0, buf.length + ' B')
  check('页面无 UTF-8 BOM', !(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), '前 3 字节 ' + buf.slice(0, 3).toString('hex'))
  markup = buf.toString('utf8')
} catch (error) {
  check('页面文件可读', false, String((error && error.message) || error))
}
async function readAsset(name, label) {
  const assetPath = resolve(pageDir, name)
  try {
    const buf = await readFile(assetPath)
    check(label + '存在且非空', buf.length > 0, buf.length + ' B')
    check(label + '无 UTF-8 BOM', !(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), '前 3 字节 ' + buf.slice(0, 3).toString('hex'))
    return buf.toString('utf8')
  } catch (error) {
    check(label + '可读', false, String((error && error.message) || error))
    return ''
  }
}
const cssText = await readAsset('index.css', '样式文件 index.css ')
const jsText = await readAsset('index.js', '脚本文件 index.js ')
// 断言前统一换行为 LF：仓库在 Windows 上可能是 CRLF checkout，不能因此误报。
css = cssText.replace(/\r\n/g, '\n')
js = jsText.replace(/\r\n/g, '\n')
// 逻辑上的整页文本：保留原来自检对 CSS/JS 内容的断言，同时不把资源再写回 HTML 文件。
const html = (markup + '\n<style>\n' + css + '\n</style>\n<script>\n' + js + '\n</script>').replace(/\r\n/g, '\n')
const bytes = Buffer.byteLength(markup, 'utf8') + Buffer.byteLength(cssText, 'utf8') + Buffer.byteLength(jsText, 'utf8')
const sha256 = createHash('sha256')
  .update(Buffer.from(markup, 'utf8'))
  .update(Buffer.from(cssText, 'utf8'))
  .update(Buffer.from(jsText, 'utf8'))
  .digest('hex')

/* ---------- 1. 文档基本形态 ---------- */
check('DOCTYPE 在前', /^\s*<!DOCTYPE html>/i.test(html))
check('charset=utf-8', /<meta charset="utf-8">/i.test(html))
check('lang=zh-CN', /<html lang="zh-CN">/i.test(html))
check('支持跟随系统与深浅主题', /<meta name="color-scheme" content="light dark">/i.test(html) && ['system', 'light', 'dark'].every(value => html.includes('data-theme-option="' + value + '"')))
check('viewport 声明', /<meta name="viewport"/i.test(html))

/* ---------- 2. 零外部引用（页面拆分后只允许同源相对 index.css / index.js） ---------- */
const externalRules = [
  ['http(s):// 绝对地址', /https?:\/\//i],
  ['协议相对地址 src="//"', /(?:src|href)\s*=\s*["']\s*\/\//i],
  ['@import', /@import/i],
  ['<img src>', /<img\b[^>]*\bsrc\s*=/i],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['new WebSocket', /\bnew\s+WebSocket\b/],
  ['importScripts', /\bimportScripts\s*\(/],
]
for (const [name, re] of externalRules) {
  const hit = re.exec(html)
  check('无外部引用：' + name, !hit, hit ? '命中：' + String(hit[0]).slice(0, 40) : '')
}
const linkTags = [...markup.matchAll(/<link\b[^>]*>/gi)].map(m => m[0])
check('样式只引同源相对 index.css（仅一个 <link rel="stylesheet">，无外链）',
  linkTags.length === 1 && /\brel=["']stylesheet["']/i.test(linkTags[0]) && /\bhref=["']index\.css["']/i.test(linkTags[0]) &&
  !/https?:|\/\//i.test(linkTags[0]), linkTags.join(' | ') || '无 <link>')
const scriptSrcTags = [...markup.matchAll(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>/gi)].map(m => m[2])
check('主脚本只引同源相对 index.js（无外链、无绝对路径、无 .. 遍历）',
  scriptSrcTags.length === 1 && scriptSrcTags[0] === 'index.js' &&
  [...markup.matchAll(/<script\b[^>]*\bsrc\s*=/gi)].length === 1, scriptSrcTags.join(' | ') || '无外链脚本')
check('静态资源已拆分：HTML 不再内联主样式/主脚本（index.css + index.js 同目录提供）',
  !/<style\b/i.test(markup) && /href="index\.css"/.test(markup) && /<script src="index\.js"><\/script>/.test(markup) &&
  css.length > 0 && js.length > 0)
/* 1.2.0：中栏官方会话视图 iframe 由 JS **动态创建/销毁**（离开页面真移除、回来重建），
   所以静态 HTML 里没有 <iframe>：这里断言「创建时 src 用相对 '/' 解析且同源」「销毁时 removeChild」。 */
check('官方 iframe 由 JS 动态创建（静态 HTML 不硬编码 iframe，才能离开即销毁）',
  !/<iframe\b/i.test(html) && /document\.createElement\('iframe'\)/.test(html) &&
  /function officialCreateFrame\(/.test(html) && /officialFrameUrl\(\)/.test(html))
check('官方 iframe 的 src 用相对 "/" 解析（兼容 Electron dsh-app: 自定义安全协议，不写死 http）',
  /new URL\('\/', location\.href\)/.test(html) && /function officialFrameUrl\(/.test(html) &&
  /function officialSameOrigin\(/.test(html))
check('官方视图 iframe 只能有一个（重复调用幂等，不允许叠多个官方页）',
  /let frame = \$\('#officialFrame'\);\s*\n\s*if \(frame\) return frame;/.test(html))
const urlCalls = [...html.matchAll(/(?<![A-Za-z])url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map(m => m[1].trim())
const badUrls = urlCalls.filter(u => !/^data:/i.test(u) && u !== '')
check('无外链 url()', badUrls.length === 0, badUrls.join(' | ') || '共 ' + urlCalls.length + ' 个 url()，均为空或 data:')
const hrefs = [...html.matchAll(/\bhref\s*=\s*["']([^"']*)["']/gi)].map(m => m[1])
const badHrefs = hrefs.filter(h => !h.startsWith('#') && !/^data:/i.test(h) && h !== 'index.css')
check('href 仅站内锚点 / SVG use（+ 同源样式表 index.css）', badHrefs.length === 0, badHrefs.join(' | ') || hrefs.length + ' 个 href')

/* ---------- 3. 同源路由：四条只读 + 一条写动作 ---------- */
const fetchArgs = [...html.matchAll(/\bfetch\s*\(\s*([^)]*)/g)].map(m => m[1].trim())
const externalFetch = fetchArgs.filter(arg => {
  const literal = /^['"`]([^'"`]*)['"`]/.exec(arg)
  if (!literal) return false
  const value = literal[1].trim()
  return /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')
})
check('fetch 只有同源相对路径', fetchArgs.length > 0 && externalFetch.length === 0, externalFetch.join(' | ') || '共 ' + fetchArgs.length + ' 处 fetch')
const apiPaths = [...html.matchAll(/fetchJson\(\s*'([^']+)'/g)].map(m => m[1].replace(/\?$/, ''))
check('老四条只读路由都读了', ['api/cluster', 'api/board', 'api/host', 'api/tiers'].every(p => apiPaths.includes(p)), '实际：' + [...new Set(apiPaths)].join(', '))
check('驾驶舱两条新只读路由都读了（M0/M1）', ['api/butler/sessions', 'api/butler/dialog'].every(p => apiPaths.includes(p)), apiPaths.filter(p => p.startsWith('api/butler')).join(', '))
check('api 路径都是相对路径', apiPaths.length > 0 && apiPaths.every(p => /^api\/(?:[a-z]+|butler\/[a-z]+)(?:\?[a-z]+=\d+)?$/.test(p)), apiPaths.join(' | '))
check('没有写死任何 api 外部地址', !/fetchJson\(\s*['"`](?:https?:|\/\/)/i.test(html))
check('写动作只走同源 POST api/action', /fetch\('api\/action'/.test(html) && /method: 'POST'/.test(html) && /JSON\.stringify\(\{ action: action \}\)/.test(html))
check('写对话通道走同源 POST api/butler/say 且带注入 token 头', /fetch\('api\/butler\/say'/.test(html) && /x-butler-write-token/.test(html) && /INJECTED_WRITE/.test(html))
check('专属会话创建/重建走同源 POST api/butler/session', /fetch\('api\/butler\/session'/.test(html) && /SESSION_ACTION_TIMEOUT_MS/.test(html))

/* ---------- 4. 标签基本闭合 ---------- */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
function stripRawText(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2')
}
const stack = []
const tagErrors = []
const tokens = stripRawText(markup).matchAll(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*?)(\/?)\s*>/g)
for (const m of tokens) {
  const closing = m[1] === '/'
  const name = m[2].toLowerCase()
  const selfClosed = m[4] === '/' || VOID.has(name)
  if (closing) {
    const top = stack.pop()
    if (top !== name) {
      tagErrors.push('</' + name + '> 遇到未闭合的 <' + top + '>')
      if (top) stack.push(top)
    }
  } else if (!selfClosed) {
    stack.push(name)
  }
  if (tagErrors.length > 6) break
}
if (stack.length) tagErrors.push('仍开：' + stack.join(','))
check('标签基本闭合', tagErrors.length === 0, tagErrors.join(' | ') || '栈干净')

/* ---------- 5. 同源外置 CSS / 内联诊断+注入脚本 / 外置主 JS ---------- */
const styles = [...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
const allScriptTags = [...markup.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
const inlineScripts = allScriptTags.filter(x => !/\bsrc\s*=/.test(x[1]))
const externalScripts = allScriptTags.filter(x => /\bsrc\s*=/.test(x[1]))
check('HTML 不再内联 <style>（样式在 index.css）', styles.length === 0, '共 ' + styles.length + ' 段')
check('内联 <script> 两段（错误诊断 + 写通道注入配置），主程序走 index.js',
  inlineScripts.length === 2 && externalScripts.length === 1, '内联 ' + inlineScripts.length + ' 段 / 外链 ' + externalScripts.length + ' 段')
{
  const cssBody = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const open = (cssBody.match(/\{/g) || []).length
  const close = (cssBody.match(/\}/g) || []).length
  check('CSS 花括号配平', open === close && open > 0, open + ' { / ' + close + ' }')
}
{
  let inlineError = ''
  inlineScripts.forEach((block, index) => {
    try {
      new Function(block[2]) // 只解析不执行
    } catch (error) {
      inlineError = inlineError || ('内联 #' + index + ': ' + String((error && error.message) || error))
    }
  })
  check('内联 JS 语法可解析（诊断 + 注入配置）', inlineError === '', inlineError)
  let jsError = ''
  try {
    new Function(js) // 只解析不执行
  } catch (error) {
    jsError = String((error && error.message) || error)
  }
  check('外置 JS 语法可解析（index.js）', jsError === '', jsError)
  check("外置 JS 开启 use strict", /^\s*(?:'use strict'|"use strict")/.test(js))
  check('外置 JS 有自执行入口', /\(function\s*\(\)/.test(js))
}

/* ---------- 6. 改名：大管家，且不再有「HTML 面板」入口名 ---------- */
check('页面标题是「大管家」', /<title>[^<]*大管家[^<]*<\/title>/.test(html), (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '')
check('品牌名是「大管家」', /class="brand-t">大管家</.test(html))
check('品牌副标 DSH Workspace', html.includes('DSH Workspace'))
check('页面不再出现「HTML 面板」入口名', !html.includes('HTML 面板') && !html.includes('HTML面板'))
check('页面不出现「快捷工作台」旧名', !html.includes('快捷工作台'))

/* ---------- 7. V7 三栏 + 五页导航 + DSH token ---------- */
check('三栏结构（side / chat / hier）', /<aside class="side">/.test(html) && /<main class="chat">/.test(html) && /<aside class="hier" id="hier"/.test(html))
const navItems = [...html.matchAll(/class="nav-item[^"]*" type="button" data-page="([a-z]+)"/g)].map(m => m[1])
check('五页导航（大管家/任务/集群/记忆/设置）', JSON.stringify(navItems) === JSON.stringify(['butler', 'tasks', 'cluster', 'memory', 'settings']), navItems.join(','))
for (const [label, page] of [['大管家', 'butler'], ['任务', 'tasks'], ['集群', 'cluster'], ['记忆', 'memory'], ['设置', 'settings']]) {
  check('导航项文案 + data-page：' + label, new RegExp('data-page="' + page + '"[\\s\\S]{0,200}?' + label).test(html) || new RegExp(label + '[\\s\\S]{0,200}?data-page="' + page + '"').test(html))
}
check('五个页面容器都在', ['butler', 'tasks', 'cluster', 'memory', 'settings'].every(p => html.includes('id="page-' + p + '"')))
const TOKENS = [
  ['--bg-base:rgb(21,21,23)', 'DSH bg-base'],
  ['--sidebar-fill:rgb(27,27,28)', 'DSH sidebar-fill'],
  ['--sidebar-active:rgb(67,69,74)', 'DSH 侧栏选中灰底'],
  ['--accent:rgb(122,170,255)', 'DSH business-primary 蓝'],
  ['--chat-w:clamp(680px,64%,920px)', 'DSH 会话列宽'],
]
for (const [token, label] of TOKENS) check('DSH token：' + label, html.includes(token), token)
check('当前导航项用 DSH 灰底而非绿色', /\.nav-item\.active\{background:var\(--sidebar-active\)/.test(html))
check('900/窄屏抽屉断点（≤1200px）', /@media \(max-width:1200px\)/.test(html) && /body\.drawer \.hier\{transform:none\}/.test(html))
check('窄屏二次断点（≤980px）', /@media \(max-width:980px\)/.test(html))
check('prefers-reduced-motion 降级动画', /@media \(prefers-reduced-motion:reduce\)/.test(html))

/* ---------- 8. 中栏：真实对话只读流（0.7.0，不再有示例对话） ---------- */
check('中栏真实对话容器在', html.includes('id="dialogList"') && html.includes('id="dialogEmpty"') && html.includes('id="thread"'))
check('页面不再有示例对话 / 静态演示', !html.includes('id="demoBadge"') && !/示例对话 · 静态演示/.test(html) && !/示例轨迹 · 静态演示/.test(html))
check('轨迹视图真实渲染（容器 + 渲染函数 + 统计行 + 降级说明，不再有 M2 未接入占位）',
  html.includes('id="traceTrajectory"') && html.includes('id="trajStats"') && html.includes('id="trajGroups"') &&
  html.includes('id="trajEmpty"') && html.includes('id="trajNote"') &&
  /function renderTrajectory\(/.test(html) && /function trajStatsOf\(/.test(html) &&
  /function trajGroupsOf\(/.test(html) && /function trajItemsOf\(/.test(html) && /function trajToolHtml\(/.test(html) &&
  /本会话暂无可展示的轨迹/.test(html) && /数据降级/.test(html) &&
  /\.tj-item\.tj-tool\{/.test(html) && !/\.tj-item\.tool\{/.test(html) &&
  /数据源：api\/butler\/dialog 真实事件/.test(html) && !/M2 未接入/.test(html))
check('轨迹不伪造轮次/步骤（缺 turn 用「第 N 段」+ 失败条目标红）',
  /不编造轮次/.test(html) && /助手步骤（未给 step）/.test(html) && /\.tj-item\.fail\{/.test(html) && /无结果/.test(html))
check('对话/轨迹 tab 在', html.includes('id="tab-dialogue"') && html.includes('id="tab-trajectory"'))
check('对话与轨迹两个容器在', html.includes('id="traceDialogue"') && html.includes('id="traceTrajectory"'))
check('DSH 风格真实对话渲染（思考折叠 / 工具卡 / composer）', /class="think"/.test(html) && /function toolCardHtml\(/.test(html) && /class="tcard/.test(html) && html.includes('class="composer-card"'))
check('真实对话轮询 + seq 去重合并', /function loadDialog\(/.test(html) && /function mergeDialogMessages\(/.test(html) && /map\.set\(message\.seq, message\)/.test(html) && /fetchJson\('api\/butler\/dialog\?'/.test(html))
check('加载更早消息（before 翻页）', /id="loadEarlier"/.test(html) && /function loadEarlierDialog\(/.test(html) && /before: oldest/.test(html))
check('composer 里挂真实快捷动作容器', /id="actionList"/.test(html) && /class="action-strip"/.test(html))

/* ---------- 9. 右栏派活层级 ---------- */
check('层级 chip T0–T3 都在', ['cntT0', 'cntT1', 'cntT2', 'cntT3'].every(id => html.includes('id="' + id + '"')))
check('层级降级 badge 在', html.includes('id="tierDegraded"'))
check('层级树容器 role=tree', /id="tree" role="tree"/.test(html))
check('层级状态图例五态', ['运行中', '空闲', '排队', '阻塞', '已完成'].every(t => html.includes(t)))
check('节点渲染函数在', /function renderNode\(/.test(html))
check('节点文本全部过 esc()', /esc\(n\.name\)/.test(html) && /esc\(n\.device\)/.test(html) && /esc\(n\.task\)/.test(html))
check('折叠 / 选中上级路径 / tooltip 代码都在', /classList\.toggle\('collapsed'\)/.test(html) && /has-sel/.test(html) && /function fillTip\(/.test(html))
check('右栏状态来自 api/butler/sessions（M0 真实 state）', /fetchJson\('api\/butler\/sessions'/.test(html) && /data\.nodes/.test(html) && /parentId/.test(html) && /statusText/.test(html))
check('右栏状态文案接真实 state（运行中/排队/等审批/等回答/空闲）', ['运行中', '排队', '等审批', '等回答', '空闲'].every(t => html.includes(t)))
check('右栏跨机节点标「只读」', /class="ro-tag"/.test(html) && /data-readonly=/.test(html) && /跨机只读/.test(html))
check('M0 未加载时退回 api/tiers 并写明降级（不编节点）', /fetchJson\('api\/tiers'/.test(html) && /右栏状态降级/.test(html) && /需重启 DSH/.test(html))
check('层级降级 badge 保留', /id="tierDegraded"/.test(html) && /会话数据降级/.test(html))
check('900 抽屉开关三件套', /id="drawerBtn"/.test(html) && /id="hierClose"/.test(html) && /id="mask"/.test(html))
check('设备只是标签（节点内 .dev chip）', /class="dev"/.test(html) && /data-device=/.test(html))

/* ---------- 10. 任务页：共享板真数据 ---------- */
check('MOCK 常量唯一存在', (html.match(/const\s+MOCK\s*=/g) || []).length === 1, '共 ' + (html.match(/const\s+MOCK\s*=/g) || []).length + ' 处定义')
for (const key of ['actions', 'tasks', 'events', 'host', 'topology', 'todosSeed']) {
  check('MOCK 含 ' + key + ' 段', new RegExp('\\n\\s*' + key + '\\s*:').test(html))
}
check('MOCK 兜底任务覆盖五种状态', ['leased', 'awaiting', 'undelivered', 'stale', 'done'].every(s => new RegExp("state:\\s*'" + s + "'").test(html)))
check('TASK_STATES 五态映射在', /const TASK_STATES = \{/.test(html) && ['leased', 'awaiting', 'undelivered', 'stale', 'done'].every(s => new RegExp(s + "\\s*:\\s*\\{\\s*text").test(html)))
check('五态 CSS 类都在', ['leased', 'awaiting', 'undelivered', 'stale', 'done', 'unknown'].every(s => new RegExp('\\.st\\.' + s + '\\{').test(html)))
check('板状态文案在', ['租约中', '等回执', '未送达', '已过期', '已完成'].every(t => html.includes(t)))
check('任务/事件渲染函数在', /function taskItem\(/.test(html) && /function eventItem\(/.test(html) && /function renderTasks\(/.test(html) && /function renderEvents\(/.test(html))
check('任务行含证据数与相对时间', html.includes('evidenceCount') && html.includes('relTime(') && /条证据/.test(html))
check('事件字段齐全（时间/任务/节点/类型/文本）', ['evt-time', 'evt-kind', 'evt-text', 'evt-meta'].every(c => html.includes(c)))
check('任务/事件 tab 与面板 id 齐全', ['taskList', 'eventList', 'taskEmpty', 'eventEmpty', 'tab-tasks', 'tab-events', 'panel-tasks', 'panel-events'].every(id => html.includes('id="' + id + '"')))
check('板状态 badge 接真实状态', /id="boardBadge"/.test(html) && /board\.badgeKind/.test(html))
check('数据过期横幅（轮询失败保留旧数据）', /id="chipStale"/.test(html) && /数据过期 · /.test(html))
check('首次失败回落 mock 的三条路径在', /state\.cluster = \{ kind: 'mock'/.test(html) && /state\.board = \{ kind: 'mock'/.test(html) && /state\.host = \{ kind: 'mock'/.test(html))
check('轮询失败不闪回 mock', /kind === 'real'/.test(html) && /noteFailure\('board'/.test(html) && /noteFailure\('cluster'/.test(html))
check('30 秒静默轮询 + 页面隐藏跳过', /const POLL_MS = 30000/.test(html) && /document\.hidden/.test(html) && /setInterval\(/.test(html))
check('层级单独 15 秒轮询', /const TIERS_POLL_MS = 15000/.test(html))
check('接口请求有超时控制', /AbortSignal\.timeout/.test(html))

/* ---------- 11. 动作真实化（0.3.0 能力保留） ---------- */
check('回执四种状态齐全', /RECEIPT_STATES = \{ ok: '成功', fail: '失败', unsupported: '暂不支持', pending: '进行中' \}/.test(html))
check('回执四态 CSS 类齐全', ['ok', 'fail', 'unsupported', 'pending'].every(s => new RegExp('\\.r-state\\.' + s + '\\{').test(html)))
check('动作按钮都由动作白名单驱动', /const ACTION_RUNNERS = \{/.test(html) && ['new-session', 'dispatch', 'board', 'notes', 'latest-report', 'open-reports-folder', 'restart-dsh'].every(id => new RegExp("'" + id + "': run").test(html)))
check('新会话走 DSH 客户端消息', /window\.parent\.postMessage\(\{ type: 'panel-action'/.test(html) && /panel-action-result/.test(html) && /requestId/.test(html))
check('客户端动作有超时与独立打开说明', /CLIENT_ACTION_TIMEOUT_MS = 2500/.test(html) && html.includes('client.js 改动需重启 DSH 后生效') && html.includes('当前页面不在 DSH 面板 iframe 里'))
check('客户端无响应回执写明超时原因', html.includes('client-timeout') && /秒内没响应动作/.test(html) && /CLIENT_ACTION_TIMEOUT_MS/.test(html))
check('派发任务不伪造：写明替代方式', html.includes('面板不能直接调 mesh_* 工具') && html.includes('dispatch-draft'))
check('宿主动作三件套在页面用到', ['probe-memory', 'latest-report', 'open-reports-folder'].every(id => html.includes(id)))
check('宿主路由缺失/失败有可读原因', html.includes('action-route-missing') && html.includes('action-unreachable') && html.includes('action-bad-response'))
check('看板不可达回执带原因', /board-unreachable/.test(html) && /board\.reason/.test(html))
check('报告预览面板齐全', ['reportPanel', 'reportMeta', 'reportContent', 'closeReport'].every(id => html.includes('id="' + id + '"')))
check('报告内容只用 textContent 渲染', /reportContent'\)\.textContent =/.test(html))
check('二级动作按钮（回执内）走 DOM 构建', /data-hint-action/.test(html) && /r-link/.test(html))
check('重启 DSH 仍禁用且写明红线', /disabled aria-describedby="disabledReason"/.test(html) && html.includes('红线：不由面板重启 DSH') && /runRestart/.test(html))
check('动作通道说明在设置页', html.includes('POST api/action（白名单动作 id）') && html.includes('POST api/butler/say') && html.includes('POST api/butler/session'))

/* ---------- 12. 集群拓扑 ---------- */
check('mock 兜底视图存在（mockView）', /function mockView\(\)/.test(html))
check('真实数据视图存在（realView）', /function realView\(data\)/.test(html))
check('渲染函数只有一份且接视图模型', /function renderTopology\(view\)/.test(html) && /renderTopology\(mockView\(\)\)/.test(html) && /renderTopology\(realView\(cluster\.data\)\)/.test(html))
check('拓扑四槽位 id', ['cloud', 'desktop', 'server', 'tablet'].every(id => new RegExp("id:\\s*'" + id + "'").test(html)))
check('拓扑 5 条边', (html.match(/\['(?:cloud|desktop|server|tablet)',\s*'(?:cloud|desktop|server|tablet)'\]/g) || []).length === 5)
check('三态都落到 DOM 类上', ["'online'", "'offline'", "'unknown'"].every(s => html.includes(s)))
check('badge 元素齐全', ['topoSource', 'topoDot', 'topoSourceText', 'topoStamp', 'topoOthers'].every(id => new RegExp('id="' + id + '"').test(stripRawText(html))))
check('真实/兜底两种 badge 文案', html.includes('真实 · interconnect') && html.includes('mock 兜底 · 真实数据不可用'))
check('title 不再编造心跳', !/最后心跳/.test(html) && !/heartbeat/.test(html))
check('未知态写清「未在 interconnect 配置」', html.includes('未在 interconnect 配置'))
check('使用 inline SVG（非 canvas）', /<svg\b/i.test(html) && !/<canvas\b/i.test(html))
check('拓扑 SVG 有 viewBox / preserveAspectRatio / title / desc', /viewBox="0 0 1000 300"/.test(html) && /preserveAspectRatio="xMidYMid meet"/.test(html) && /id="topoTitle"/.test(html) && /id="topoDesc"/.test(html))
check('拓扑节点容器存在', /id="topoEdges"/.test(html) && /id="topoNodes"/.test(html))
check('节点可键盘聚焦（tabindex）', /tabindex="0"/.test(html))
check('设备/链路列表接真实字段', /function renderClusterList\(/.test(html) && /peer\.link/.test(html) && /peer\.origin/.test(html))

/* ---------- 13. 记忆 / 设置页 ---------- */
check('记忆页真探测入口', /id="memoryProbe"/.test(html) && /fireAction\('notes'\)/.test(html))
check('记忆状态文案来自真实回执', /state\.memory = \{ kind: 'ok'/.test(html) && /state\.memory = \{ kind: 'fail'/.test(html))
check('设置页版本是 1.3.0', /id="setVersion">1\.3\.0</.test(html) && /setVersion\.textContent = '1\.3\.0'/.test(html))
/* 0.9.5：页脚版本行精简为「v0.9.x · 驾驶舱」，副标全文移到 title（信息不丢，只是不常驻占位）。 */
check('页脚版本是 1.3.0', /v1\.3\.0 · 驾驶舱</.test(html) && /title="驾驶舱 · 写通道 M2 · 模型\/档位 · 自诊断"/.test(html))
check('设置页列出七条只读路由', /api\/cluster · api\/board · api\/host · api\/tiers · api\/alerts · api\/butler\/sessions · api\/butler\/dialog/.test(html))
check('设置页列出写通道路由（say/session）', /POST api\/butler\/say/.test(html) && /POST api\/butler\/session/.test(html))
check('设置页数据源接真实字段', /id="setBoard"/.test(html) && /id="setTiersSource"/.test(html) && /id="setHost"/.test(html) && /id="setButler"/.test(html))
check('设置页显示专属会话与写通道现场状态', /id="setPinned"/.test(html) && /id="setWrite"/.test(html) && /function writeChannelState\(/.test(html))
check('设置页写明重启要求', /api\/butler\/sessions/.test(html) && /official 段/.test(html) && /需重启 DSH 后才生效/.test(html))

/* ---------- 13.2 1.3.0：网络路线（设置页；GET/POST api/butler/route） ---------- */
check('设置页有「网络路线」区块（卡片 / 表格 / 全局默认 / 刷新按钮）',
  /id="routeCard"/.test(html) && /id="routeTable"/.test(html) && /id="routeDefault"/.test(html) &&
  /id="routeRefresh"/.test(html) && html.includes('网络路线'))
/*
 * 纯函数 routeRowsOf 从页面里抽出来在 Node 里实跑：行数必须严格等于快照设备数，
 * 顺序与设备名一致（不做假行、不漏行、不按设备名过滤）。
 */
const routeBegin = html.indexOf('/* __DSHHP_ROUTE_BEGIN__ */')
const routeEnd = html.indexOf('/* __DSHHP_ROUTE_END__ */')
let routeRowsFn = null
let routeRowsError = ''
if (routeBegin === -1 || routeEnd <= routeBegin) {
  routeRowsError = '页面里找不到 __DSHHP_ROUTE_BEGIN__/END 纯函数标记'
} else {
  try {
    const routeCode = html.slice(routeBegin + '/* __DSHHP_ROUTE_BEGIN__ */'.length, routeEnd)
    routeRowsFn = new Function(routeCode + '\nreturn routeRowsOf;')()
  } catch (error) {
    routeRowsError = String((error && error.message) || error)
  }
}
const ROUTE_FIXTURE = {
  prefs: { default: 'auto', devices: {} },
  devices: [
    { name: 'server', managed: true, preference: 'ssh', preferenceSource: 'device', health: 'up',
      actual: { mode: 'ssh', fallback: false, source: 'carrier' }, latencyMs: 12,
      availableModes: ['auto', 'iroh', 'ssh', 'frp'], degradedReason: null, lastError: null },
    { name: 'cloud', managed: true, preference: 'auto', preferenceSource: 'auto', health: 'degraded',
      actual: { mode: 'frp', fallback: true, source: 'carrier' }, latencyMs: null,
      availableModes: ['auto', 'frp'], degradedReason: 'ssh 不可用：没有配置 sshCommand', lastError: null },
    { name: 'mcloud', managed: true, preference: 'iroh', preferenceSource: 'device', health: 'down',
      actual: { mode: null, fallback: false, source: 'carrier' }, latencyMs: null,
      availableModes: ['auto', 'iroh'], degradedReason: null, lastError: '探活失败：timeout' },
    { name: 's5', managed: false, preference: 'auto', preferenceSource: 'auto', health: 'down',
      actual: { mode: null, fallback: false, source: 'external' }, latencyMs: null,
      availableModes: ['auto'], degradedReason: null, lastError: null, note: '外部链路（不由本插件承载）：只观测' },
  ],
}
let routeRows = []
try {
  routeRows = routeRowsFn ? routeRowsFn(ROUTE_FIXTURE) : []
} catch (error) {
  routeRowsError = routeRowsError || String((error && error.message) || error)
}
check('网络路线表格行数 = 快照设备数（纯函数实测：4 设备 → 4 行，名字/顺序一致）',
  routeRowsError === '' && routeRows.length === ROUTE_FIXTURE.devices.length &&
  routeRows.map(row => row.name).join(',') === 'server,cloud,mcloud,s5',
  routeRowsError || ('rows=' + routeRows.length + ' names=' + routeRows.map(row => row.name).join(',')))
check('网络路线按设备逐行建 DOM（data-device 行由快照渲染，不是静态假行）',
  /function renderRoute\(/.test(html) && /rows\.forEach\(function \(view\)/.test(html) &&
  /row\.setAttribute\('data-device', view\.name\)/.test(html))
check('行内下拉/全局默认会 POST api/butler/route（同源、带注入 token、只发偏好）',
  /fetch\('api\/butler\/route'/.test(html) && /method: 'POST'/.test(html) &&
  /'x-butler-write-token': INJECTED_WRITE\.token/.test(html) &&
  /payload\.devices\[name\] = \{ mode: select\.value \}/.test(html) && /saveRoutePrefs\(\{ default: globalSelect\.value \}/.test(html))
check('外部链路（managed:false）不给切换：下拉与「测试」按钮都禁用并写明原因',
  /select\.disabled = !view\.managed/.test(html) && /testButton\.disabled = !view\.managed/.test(html) &&
  /外部链路（不由本插件承载）/.test(html))
check('实际路线异步生效不假装即时（保存后自动跑「测试」轮询；6 秒超时如实回执）',
  /ROUTE_TEST_TIMEOUT_MS = 6000/.test(html) && /function testRouteDevice\(/.test(html) &&
  /status: 'timeout'/.test(html) && /秒内生效/.test(html))
check('820 档不溢出（≤900px 两行布局：理由列独占一行，文本列 minmax(0,…) 可收缩、标题不换行）',
  /@media \(max-width:900px\)\{[\s\S]{0,1800}\.route-row\{grid-template-columns:minmax\(84px,1\.2fr\) minmax\(76px,1fr\) 96px 48px;grid-template-areas:"name actual mode test" "reason reason reason reason"/.test(html) &&
  /\.route-reason\{grid-area:reason;white-space:normal/.test(html) &&
  /#route-h\{white-space:nowrap\}/.test(html))

/* ---------- 13.3 1.4.0：frp 公网目标覆盖（设置页；GET/POST api/butler/frp） ---------- */
check('设置页有「frp 公网目标」区块（卡片 / 表格 / 刷新按钮）',
  /id="frpCard"/.test(html) && /id="frpTable"/.test(html) && /id="frpHint"/.test(html) &&
  /id="frpRefresh"/.test(html) && html.includes('frp 公网目标'))
check('写动作路由列出 POST api/butler/frp（只写 frp-targets.json）', /POST api\/butler\/frp/.test(html) && /frp-targets\.json/.test(html))
const frpBegin = html.indexOf('/* __DSHHP_FRP_BEGIN__ */')
const frpEnd = html.indexOf('/* __DSHHP_FRP_END__ */')
let frpPure = null
let frpPureError = ''
if (frpBegin === -1 || frpEnd <= frpBegin) {
  frpPureError = '页面里找不到 __DSHHP_FRP_BEGIN__/END 纯函数标记'
} else {
  try {
    const frpCode = html.slice(frpBegin + '/* __DSHHP_FRP_BEGIN__ */'.length, frpEnd)
    frpPure = new Function(frpCode + '\nreturn { frpRowsOf, frpPayloadOf };')()
  } catch (error) {
    frpPureError = String((error && error.message) || error)
  }
}
const FRP_FIXTURE = {
  peers: [
    { name: 'server', source: 'override',
      configured: { remoteHost: 'config.example', remotePort: 1000, mode: 'tcp' },
      override: { remoteHost: 'tunnel.sakurafrp.cc', remotePort: 12345, mode: 'http' },
      effective: { remoteHost: 'tunnel.sakurafrp.cc', remotePort: 12345, mode: 'http' } },
    { name: 'mcloud', source: 'config',
      configured: { remoteHost: 'm.example', remotePort: 2000, mode: 'https' },
      override: null,
      effective: { remoteHost: 'm.example', remotePort: 2000, mode: 'https' } },
    { name: 'empty', source: 'none', configured: null, override: null, effective: null },
  ],
}
let frpRows = []
let frpPayloadSave = null
let frpPayloadClear = null
let frpPayloadBad = null
try {
  if (frpPure) {
    frpRows = frpPure.frpRowsOf(FRP_FIXTURE)
    frpPayloadSave = frpPure.frpPayloadOf('server', { host: ' tunnel.sakurafrp.cc ', port: '12345', mode: 'http' })
    frpPayloadClear = frpPure.frpPayloadOf('server', { clear: true })
    frpPayloadBad = frpPure.frpPayloadOf('server', { host: '', port: '12345', mode: 'http' })
  }
} catch (error) {
  frpPureError = frpPureError || String((error && error.message) || error)
}
check('frp 目标表格行数 = 快照 peers 数（纯函数实测：3 peer → 3 行，来源与回填如实）',
  frpPureError === '' && frpRows.length === FRP_FIXTURE.peers.length &&
  frpRows.map(row => row.name).join(',') === 'server,mcloud,empty' &&
  frpRows[0].source === 'override' && frpRows[0].host === 'tunnel.sakurafrp.cc' && frpRows[0].port === '12345' &&
  frpRows[0].hasOverride === true && frpRows[1].sourceText === '配置文件' && frpRows[1].hasOverride === false &&
  frpRows[2].effectiveText === '未设置' && frpRows[2].host === '',
  frpPureError || ('rows=' + frpRows.length))
check('frp 表单纯函数：保存带 host/port/mode，清除发 null，空地址不误当清除',
  frpPureError === '' &&
  frpPayloadSave.ok === true &&
  frpPayloadSave.payload.devices.server.remoteHost === 'tunnel.sakurafrp.cc' &&
  frpPayloadSave.payload.devices.server.remotePort === 12345 &&
  frpPayloadSave.payload.devices.server.mode === 'http' &&
  frpPayloadClear.ok === true && frpPayloadClear.payload.devices.server === null &&
  frpPayloadBad.ok === false && /公网地址不能为空/.test(frpPayloadBad.reason),
  frpPureError || 'payload mismatch')
check('frp 保存走 POST api/butler/frp（同源、带注入 token、不假装即时生效）',
  /fetchJson\('api\/butler\/frp'/.test(html) && /fetch\('api\/butler\/frp'/.test(html) &&
  /method: 'POST'/.test(html) && /'x-butler-write-token': INJECTED_WRITE\.token/.test(html) &&
  /承载层异步重连/.test(html) && /function saveFrpTarget\(/.test(html) && /function initFrpSettings\(/.test(html) &&
  /row\.setAttribute\('data-device', view\.name\)/.test(html))
check('frp 卡片 900px 以下不溢出（grid 两行布局、文本列 minmax(0,…)）',
  /@media \(max-width:900px\)\{[\s\S]{0,900}\.frp-row\{grid-template-columns:minmax\(84px,1fr\) minmax\(120px,1\.3fr\) 68px 96px/.test(html) &&
  /\.frp-msg\{min-width:0;/.test(html) && /#frp-h\{white-space:nowrap\}/.test(html))

/* ---------- 13.5 一行细状态条（0.8.0，替代 0.5.0 三问条主位） ---------- */
check('细状态条容器在（statusBar + 展开按钮 + 详情面板）', /id="statusBar"/.test(html) && /id="statusToggle"/.test(html) && /id="statusDetail"/.test(html) && /aria-label="状态条/.test(html))
check('细状态条高度 36–44px（min-height:40px / max-height:44px 且无大块 padding）', /\.sb-main\{[^}]*min-height:40px;[^}]*max-height:44px/.test(html) || /min-height:40px;max-height:44px/.test(html) || /\.sb-main\{[^}]*min-height:40px[^}]*max-height:44px/.test(html))
check('细状态条默认一行：摘要 + dot + chips + 展开箭头', /id="statusSummary"/.test(html) && /id="statusDot"/.test(html) && /id="statusChips"/.test(html) && /class="i sb-chev"/.test(html))
check('摘要文案口径（需要你 N 条 · 高 H 中 M / 一切正常 · 在管 X 个活 · 板 Y 任务）', /需要你 ' \+/.test(html) && /一切正常/.test(html) && /在管 ' \+/.test(html) && /'板 ' \+/.test(html))
check('详情面板默认收起（status-detail[hidden] + data-expanded=false）', /<div class="status-detail" id="statusDetail" hidden>/.test(html) && /id="statusBar" data-expanded="false"/.test(html) && /detail\.hidden = !state\.statusBar\.expanded/.test(html))
check('有 high 告警默认展开、同一批不重复抢回（lastHighSig）', /function renderStatusBar\(/.test(html) && /state\.statusBar\.lastHighSig !== sig/.test(html) && /setStatusBarExpanded\(true\)/.test(html))
check('健康/降级用一枚小 chip 提示（N 项降级 / 健康）', /项降级<\/span>/.test(html) && /sb-chip ok">健康/.test(html) && /function statusCounts\(/.test(html))
check('折叠面板里仍是原三问三块（是否需要我 / 系统是否健康 / 这件事的历史）', /id="statusDetail"[\s\S]{0,900}id="tqNeeds"[\s\S]{0,600}id="tqHealth"[\s\S]{0,600}id="tqHistory"/.test(html))
for (const [id, text] of [['tqNeeds', '是否需要我'], ['tqHealth', '系统是否健康'], ['tqHistory', '这件事的历史']]) {
  check('三问项齐：' + text, new RegExp('id="' + id + '"').test(html) && html.includes(text) && new RegExp('id="' + id + 'N"').test(html) && new RegExp('id="' + id + 'List"').test(html))
}
check('三问健康态不占位（计数=列表长度）', /count\.textContent = String\(rows\.length\)/.test(html) && /block\.hidden = true/.test(html))
check('三问每行说「在等谁、要什么」', /class="tq-who">在等 <b>/.test(html) && /class="tq-want">要 /.test(html))
check('三问第一问只认真实板数据（awaiting/undelivered/stale/官方可认领）', /task\.state === 'awaiting'/.test(html) && /task\.state === 'undelivered'/.test(html) && /task\.state === 'stale'/.test(html) && /task\.ready === true && !task\.ownerName/.test(html))
check('三问第二问逐行列系统问题（链路/板/投影/本机/层级）', /function tqHealth\(/.test(html) && /官方 Agent Teams 投影/.test(html) && /官方任务板不可用/.test(html))
check('三问第三问用选中节点或最近任务历史', /function tqHistory\(/.test(html) && /state\.tierSelectedId/.test(html) && /最近任务 /.test(html))

/* ---------- 13.6 官方 TeamTaskView（0.5.0） ---------- */
check('官方 TeamTaskStatus 中文文案（不直接显示英文）', /const TEAM_STATUS = \{ pending: '待办'/.test(html) && /in_progress: '进行中'/.test(html) && /completed: '已完成'/.test(html) && /deleted: '已取消'/.test(html))
check('TeamBoard.tsx 的 status→StateDot 映射在', /const TEAM_DOT = \{ pending: 'idle', in_progress: 'ongoing', completed: 'done'/.test(html) && /function teamDot\(/.test(html) && /return 'warning'/.test(html))
check('StateDot 五态 CSS 在（idle/ongoing/done/warning/error）', ['.sd{', '.sd.ongoing{', '.sd.done{', '.sd.warning{', '.sd.error{'].every(rule => html.includes(rule)))
check('任务卡片用 TeamTaskView 字段渲染', /officialRows/.test(html) && /blockedByText\(task\)/.test(html) && /writeScopesText\(task\)/.test(html) && /task\.writeScopeWarnings/.test(html) && /就绪：/.test(html))
check('mesh 缺列如实写（unsupported）', /unsupportedText\(/.test(html) && /数据源不含依赖/.test(html) && /数据源不含写域/.test(html))
check('报告五态中文口径在', ['进行中', '可接手', '受阻', '失败', '已撤销'].every(t => html.includes(t)))
check('官方任务板卡片与降级文案在', ['officialCard', 'officialList', 'officialEmpty', 'officialHint', 'officialCount', 'officialLegend'].every(id => html.includes('id="' + id + '"')) && /官方任务板不可用（/.test(html))
check('官方任务板接 api/board 的 official 段', /board\.data\.official/.test(html) && /official\.available/.test(html) && /official\.tasks/.test(html))
check('官方任务板不拿 mock 冒充', /board\.kind === 'mock'/.test(html) && /官方任务板不可用（共享板接口整体不可达/.test(html))
check('设置页显示官方任务板数据源', /id="setOfficial"/.test(html) && /official\.teams/.test(html))

/* ---------- 13.7 官方 subagent 契约（0.5.0） ---------- */
check('官方 subagent 地址契约字段在', /parentSessionId/.test(html) && /childSessionId/.test(html) && /SUBAGENT_MODE = \{ 'one-shot': '一次性', continuable: '可续聊', unknown: '未知' \}/.test(html))
check('层级卡片显示 mode 并对齐官方契约', /data-mode=/.test(html) && /data-child-session=/.test(html) && /data-parent-session=/.test(html) && /tipRow\('子会话'/.test(html))
check('层级数据源显示官方投影可达性', /source\.subagentMode/.test(html) && /契约：官方投影/.test(html))

/* ---------- 13.8 TRAIL 告警（0.6.0） ---------- */
check('页面读取 api/alerts 且校验响应结构', /fetchJson\('api\/alerts'/.test(html) && /function isAlertsPayload\(/.test(html) && /function loadAlerts\(/.test(html))
check('告警失败有一致降级（404 需重启 / 保留旧数据）', /state\.alerts = \{ kind: 'missing'/.test(html) && /api\/alerts 路由尚未加载（HTTP 404）/.test(html) && /noteFailure\('alerts'/.test(html))
check('第一问接告警：高/中 → 「需要你：N 条」', /function renderNeedsAlerts\(/.test(html) && /需要你：/.test(html) && /alertFold/.test(html))
check('无告警明说「当前没有需要你处理的异常」', /当前没有需要你处理的异常/.test(html) && /alertFoldLow/.test(html) && /不占「需要你」计数/.test(html))
check('告警卡字段齐全（严重度/类目/为什么/建议/证据）', /function alertCardHtml\(/.test(html) && ['al-sev', 'al-cat', 'al-subject', 'al-why', 'al-fix', 'al-evi'].every(cls => html.includes('class="' + cls)) && /证据：/.test(html) && /建议：/.test(html))
check('告警三级配色 CSS 在', ['.al-sev.high{', '.al-sev.medium{', '.al-sev.low{', '.alert-card.sev-high{', '.alert-card.sev-medium{', '.alert-card.sev-low{'].every(rule => html.includes(rule)))
check('任务卡命中告警有小标记且可跳转', /function taskAlertFlags\(/.test(html) && /data-alert-jump/.test(html) && /function jumpToAlert\(/.test(html) && /jumpToAlert\(jump\.getAttribute\('data-alert-jump'\)\)/.test(html))
check('告警标记/卡片文本都过 esc()', /esc\(alert\.why/.test(html) && /esc\(alert\.suggestion/.test(html) && /esc\(alert\.categoryLabel/.test(html) && /esc\(alert\.subject/.test(html))
check('告警降级回退旧路径（Host 未重启时行为不变）', /if \(alertsData\(\) !== null\) renderNeedsAlerts\(\)/.test(html) && /else tqFill\('tqNeeds'/.test(html) && /function statusSummaryText\(/.test(html))
check('告警接 30 秒轮询 + body.dataset 标记', /loadAlerts\(\);/.test(html) && /setDatasetFlag\('alerts'/.test(html) && /state\.alerts = \{ kind: 'real'/.test(html))
check('设置页显示告警数据源', /id="setAlerts"/.test(html) && /function alertsSummary\(/.test(html) && /TRAIL 规则 /.test(html))
check('设置页写清告警路由只读与限制', /api\/alerts（TRAIL 规则，只读）/.test(html) || /api\/alerts/.test(html))

/* ---------- 13.9 大管家驾驶舱 M0+M1（0.7.0，只读） + M2 写通道（0.8.0） ---------- */
check('M0 会话清单：路由 + 响应校验 + binding', /fetchJson\('api\/butler\/sessions'/.test(html) && /function isButlerPayload\(/.test(html) && /binding\.resolvedBy/.test(html))
check('M0 会话选择器（选项来自会话清单 + 自动绑定项）', /id="sessionPick"/.test(html) && /自动（配置 \/ 最近根会话）/.test(html) && /function renderSessionPicker\(/.test(html) && /<optgroup/.test(html))
check('M1 对话响应校验 + 窗口参数', /function isDialogPayload\(/.test(html) && /function dialogQuery\(/.test(html) && /DIALOG_LIMIT/.test(html) && /sessionId/.test(html))
check('写通道三层闸门：token 注入 + allowWrite + 只认专属会话',
  /window\.__DSH_PANEL_WRITE__ = \/\*__DSH_PANEL_WRITE__\*\/null;/.test(markup) &&
  /const INJECTED_WRITE = .*window\.__DSH_PANEL_WRITE__/.test(js) &&
  !/const INJECTED_WRITE = \/\*__DSH_PANEL_WRITE__\*\/null/.test(js) &&
  /injected\.allowWrite !== true/.test(html) && /binding\.resolvedBy !== 'config'/.test(html) && /function writeChannelState\(/.test(html))
check('写通道默认禁用并写明原因（禁用态不假装能发）', /id="prompt"[^>]*disabled/.test(html) && /id="sendBtn"[^>]*disabled/.test(html) && /写通道不可用：/.test(html) && /id="composerRoTag"/.test(html))
check('每次发送二次确认（没有「不再提醒」）', /id="confirmMask"/.test(html) && /id="confirmSend"/.test(html) && /id="confirmCancel"/.test(html) && /function openSayConfirm\(/.test(html) && /function sendButlerSay\(/.test(html) && /event\.key === 'Enter' && !event\.shiftKey/.test(html) && /mask\.addEventListener\('click'/.test(html))
check('二次确认文案写明会花钱/写历史', /消耗模型额度/.test(html) && /写入对话历史/.test(html) && /不做催办 \/ 中断 \/ 归档/.test(html))
check('写通道错误如实回执（401/403/404/405/429 分支）', /say-route-missing/.test(html) && /say-unreachable/.test(html) && /unsupported === true \? '写通道未加载：'/.test(html) && /function sayResultFromResponse\(/.test(html))
check('附件按钮明确禁用（本轮仅文本，无 hover 假象）', /id="attachBtn"/.test(html) && /本轮仅文本/.test(html) && /aria-disabled="true" disabled/.test(html) && /\.add:disabled\{/.test(html) && /\.add:disabled:hover/.test(html))
check('专属会话 pin 标签「大管家 · 常驻」+ 配置固定文案', /id="bindPinned" hidden>大管家 · 常驻/.test(html) && /配置固定 · 专属会话/.test(html) && /function butlerLabelOf\(/.test(html))
check('领导预设标注：agentPreset → 名字后加「· 领导预设」', /function butlerLabelOf\(/.test(html) && /' · 领导预设'/.test(html) && /binding\.agentPreset/.test(html) && /butlerLabelOf\(bindingOf\(\)\)/.test(html))
check('还没建会话时给「创建专属会话」（ensure），不存在时给「重建专属会话」（rebuild）', /needCreate \? '创建专属会话' : '重建专属会话'/.test(html) && /专属会话尚未创建：/.test(html) && /'rebuild' : 'ensure'/.test(html))
check('专属会话丢失：显示原因 + 重建按钮（不静默回退）', /大管家会话不存在：/.test(html) && /id="rebuildBtn"/.test(html) && /function rebuildButlerSession\(/.test(html) && /missingPinned/.test(html))
/* ---------- 13.8b 1.3.0：真会话一键直达 / 置顶 / 首次 ensure ---------- */
check('1.3.0 工具条「打开官方会话」按钮（真会话桥 → 官方 openSession）',
  /<button class="icon-btn" type="button" id="openOfficialBtn"/.test(html) && /#i-monitor/.test(html) &&
  /function openButlerSession\(/.test(html) && /callClient\('open-session'/.test(html) &&
  /uiWorkspace\.openSession/.test(html) && /打开官方会话失败：/.test(html) && /官方会话入口未加载：/.test(html) &&
  /open\.addEventListener\('click', function \(\) \{ void openButlerSession\(\); \}\)/.test(html))
check('1.3.0 绑定条置顶按钮 + 放置状态提示（官方 pin，失败不影响其它功能）',
  /id="pinBtn"/.test(html) && /id="placeTag"/.test(html) && /function pinButlerSession\(/.test(html) &&
  /callClient\('pin-session'/.test(html) &&
  /' · 已置顶' : ' · 未置顶'/.test(html) && /置顶状态未知/.test(html) && /置顶失败：/.test(html) &&
  /pin\.addEventListener\('click', function \(\) \{ void pinButlerSession\(\); \}\)/.test(html) &&
  /binding\.placementAvailable === true/.test(html))
check('1.3.0 首次 ensure 只做一次（空配置才自动建；会话丢失不自动重建）',
  /function maybeAutoEnsure\(/.test(html) && /autoEnsureAttempted/.test(html) &&
  /binding\.sessionId !== ''\) return/.test(html) && /void rebuildButlerSession\(\)/.test(html) &&
  /safeStep\('initButlerSessionActions', initButlerSessionActions\)/.test(html))
check('1.3.0 真会话桥超时兜底（点了没反应必给提示，不静默）',
  /OPEN_SESSION_TIMEOUT_MS = 8000/.test(html) && /PIN_SESSION_TIMEOUT_MS = 8000/.test(html) &&
  /秒内没响应动作/.test(html) && /pendingClientActions/.test(html))
check('切到别的会话只读查看（写通道只对专属会话）', /当前查看的是其它会话（只读）/.test(html) && /手动选择 · 只读/.test(html) && /当前是自动绑定：写通道只对配置里的专属大管家会话生效/.test(html))
check('空/不可用诚实提示（找不到会话不编对话）', /真实对话路由尚未加载/.test(html) && /对话不可用：/.test(html) && /该会话还没有消息/.test(html) && /会话暂不可用/.test(html) && /if \(list\.innerHTML !== ''\) list\.innerHTML = ''/.test(html))
check('顶部显示绑定会话标题与真实状态点', /id="sessTitle"/.test(html) && /id="dlgStateText"/.test(html) && /id="dlgDot"/.test(html) && /id="bindMode"/.test(html) && /function renderDialogHeader\(/.test(html))
check('轮询：M0 10 秒 / M1 2 秒且隐藏页跳过', /BUTLER_POLL_MS = 10000/.test(html) && /DIALOG_POLL_MS = 2000/.test(html) && /state\.dialog\.kind !== 'real'/.test(html) && /document\.hidden/.test(html))
check('对话计数与工具数进 composer 状态条', /id="pillDialog"/.test(html) && /'消息 ' \+/.test(html) && /' · 工具 ' \+/.test(html))
check('思考默认折叠 / 工具卡 result 截断显示（不塞大输出）', /row\.thinking/.test(html) && /tcard/.test(html) && /result\.summary/.test(html))
check('消息文本全部过 esc()（XSS 防线）', /esc\(text\)/.test(html) && /esc\(row\.name/.test(html) && /esc\(args \|\| '—'\)/.test(html))
check('M1 无可用会话时顶部标题回落主控台（不冒充会话）', /'大管家 · 主控台'/.test(html) && /未绑定/.test(html))
/* ---------- 14. 本机 / 待办能力不退化 ---------- */
check('本机小部件接 api/host 真值', /function renderHostModule\(/.test(html) && /host\.data\.memory/.test(html) && /fmtBytes\(/.test(html))
check('localStorage 待办键存在', /localStorage/.test(html) && /STORE_KEY/.test(html))
check('待办表单/列表/计数 id 齐全', ['todoForm', 'todoInput', 'todoList', 'todoCount', 'storeHint', 'todoSummary', 'clearDone', 'todoEmpty'].every(id => html.includes('id="' + id + '"')))
check('待办在任务页（五页导航内）', /id="page-tasks"[\s\S]*id="todoForm"/.test(html))

/* ---------- 15. id / XSS / 交互 ---------- */
const requiredIds = ['toast', 'chipStale', 'chipStaleText', 'statDevices', 'statBoard', 'sfSub', 'sfDev',
  'sessTitle', 'sessionPick', 'bindMode', 'dlgStateText', 'dlgDot', 'dlgRoTag', 'dialogList', 'dialogEmpty',
  'loadEarlierWrap', 'loadEarlier', 'loadEarlierHint', 'trajBadge', 'pillDialog', 'composerRo',
  'traceDialogue', 'traceTrajectory', 'actionList', 'receiptList', 'clearReceipt',
  'reportPanel', 'reportMeta', 'reportContent', 'closeReport', 'taskList', 'eventList','taskEmpty','eventEmpty',
  'todoForm', 'todoInput', 'todoList', 'todoCount', 'storeHint', 'todoSummary', 'clearDone', 'todoEmpty',
  'topoEdges', 'topoNodes', 'topoSource', 'topoDot', 'topoSourceText', 'topoStamp', 'topoOthers',
  'tree', 'cntT0', 'cntT1', 'cntT2', 'cntT3', 'tierDegraded', 'hier', 'hierScroll', 'drawerBtn', 'hierClose', 'mask', 'tip',
  'boardBadge', 'boardBadgeText', 'recentHint', 'clusterList', 'memoryProbe', 'memoryState', 'memoryBadge', 'memoryBadgeText',
  'setVersion', 'setBoard', 'setOfficial', 'setCluster', 'setHost', 'setTiersSource', 'setButler', 'setPinned', 'setWrite', 'disabledReason', 'sendBtn', 'prompt', 'drawerCount', 'hhDesc', 'tierHint', 'tierSourceHint',
  'statusBar', 'statusToggle', 'statusSummary', 'statusDot', 'statusChips', 'statusDetail',
  'bindPinned', 'bindNote', 'rebuildBtn', 'dlgWriteTag', 'composerRoTag',
  'confirmMask', 'confirmTitle', 'confirmTarget', 'confirmPreview', 'confirmSend', 'confirmCancel', 'dlgStreamBadge',
  'tqNeeds', 'tqNeedsN', 'tqNeedsList', 'tqHealth', 'tqHealthN', 'tqHealthList', 'tqHistory', 'tqHistoryN', 'tqHistoryList',
  'officialCard', 'officialList', 'officialEmpty', 'officialHint', 'officialCount', 'officialLegend', 'setAlerts',
  'navUnread', 'contUptime', 'contRebuild', 'restoreNote', 'pillContext', 'pillContextWrap',
  'digestBtn', 'digestPanel', 'digestMeta', 'digestBody', 'closeDigest',
  'officialView', 'officialNote', 'officialNoteText', 'officialRetry', 'composerDock', 'viewModeTag',
  'openOfficialBtn', 'placeTag', 'pinBtn']
const markupOnly = stripRawText(html)
const missingIds = requiredIds.filter(id => !new RegExp('id="' + id + '"').test(markupOnly))
check('关键 id 齐全', missingIds.length === 0, missingIds.join(',') || requiredIds.length + ' 个都在')
const allIds = [...markupOnly.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]).filter(id => /^[A-Za-z][\w:.-]*$/.test(id))
const dupIds = allIds.filter((id, i) => allIds.indexOf(id) !== i)
check('页面 id 不重复', dupIds.length === 0, [...new Set(dupIds)].join(',') || allIds.length + ' 个静态 id')
check('XSS 防护：动态文本过 esc()', /function esc\(/.test(html) && /esc\(task\.title/.test(html) && /esc\(event\.text/.test(html))
check('导航切换函数与五页联动', /function setPage\(/.test(html) && /PAGES = \['butler', 'tasks', 'cluster', 'memory', 'settings'\]/.test(html))
check('刷新按钮真刷新四条路由', /id="refreshBtn"/.test(html) && /function refreshAll\(/.test(html))
check('渲染状态写进 body.dataset（无头自检用）', /body\.dataset\[kind\]/.test(html))

/* ---------- 13.9 0.9.0：系统注入默认折叠 + 流式 SSE（调研报告 §5-A2/A3/B3/B6） ---------- */
check('注入折叠用原生 details.ctx-row（默认收起）', /<details class="ctx-row"/.test(html) && /class="ctx-head"/.test(html) && /class="ctx-body"/.test(html))
check('折叠态 24px 一行 + 展开体 141px 滚动 + 11/16 代码字体 + pre-wrap', /\.ctx-head\{[^}]*height:24px/.test(html) && /\.ctx-body\{[^}]*max-height:141px/.test(html) && /\.ctx-body\{[^}]*font:400 11px\/16px var\(--mono\)/.test(html) && /\.ctx-body\{[^}]*white-space:pre-wrap/.test(html))
check('折叠行四段：标签 + source + 摘要 + 行数/大小', /class="ctx-title"/.test(html) && /class="ctx-source"/.test(html) && /class="ctx-summary"/.test(html) && /class="ctx-meta"/.test(html))
check('不再整段直出系统注入（旧 .msg.notice .body 已移除）', !/\.msg\.notice \.body\{/.test(html) && /noticeView\(row\)/.test(html))
check('客户端兜底摘要（host 没给 summary 也能折叠）', /function clientInjectionSummary\(/.test(html) && /function noticeView\(/.test(html) && /row\.sourceLabel/.test(html))
check('展开体 20k 截断并标注', /NOTICE_TEXT_MAX = 20000/.test(html) && /已截断，共 ' \+ view\.chars/.test(html))
check('SSE 只绑绑定会话：EventSource + api/butler/dialog/stream（URL 不带 token）', /new EventSource\(STREAM_PATH \+ '\?sessionId=' \+ encodeURIComponent\(sessionId\)\)/.test(html) && /STREAM_PATH = 'api\/butler\/dialog\/stream'/.test(html) && !/EventSource\([^)]*token/.test(html))
check('live 气泡独立增量渲染且不写进 durable messages', /function liveBubbleInnerHtml\(/.test(html) && /function liveBubbleHtml\(/.test(html) && /live-cursor/.test(html) && /syncDialogLiveNode\(list\)/.test(html) && /list\.appendChild\(dialogLiveNode\)/.test(html) && /commitDialogList\(list, html\)/.test(html) && !/html \+= liveBubbleHtml\(\)/.test(html) && !/state\.dialog\.messages\.push\([^)]*live/.test(html))
check('durable 列表内容未变不写 DOM + 按住指针推迟重建（点击不被吞）', /dialogDurableHtml/.test(html) && /if \(durableHtml !== dialogDurableHtml\)/.test(html) && /if \(dialogPointerDown\) \{ dialogRebuildPending = true; return; \}/.test(html) && /function initDialogPointerGuard\(/.test(html) && /safeStep\('initDialogPointerGuard', initDialogPointerGuard\)/.test(html) && /if \(dialogRebuildPending\) \{/.test(html))
check('live 节点回收：断流/换绑时移除（closeDialogStream + resetDialogRenderCache）', /function resetDialogRenderCache\(/.test(html) && /resetDialogRenderCache\(\)/.test(html) && /dialogLiveNode\.parentNode\.removeChild\(dialogLiveNode\)/.test(html) && /typeof renderDialog === 'function'/.test(html))
check('实时/轮询/离线徽标 + body.dataset.stream', /id="dlgStreamBadge"/.test(html) && /function streamBadge\(kind\)/.test(html) && /'实时' : /.test(html) && /'轮询' : /.test(html) && /'离线'/.test(html) && /document\.body\.dataset\.stream = kind/.test(html))
check('断线退轮询 + 30s 重连 + tick 去抖 + 页面隐藏关 ES', /STREAM_RETRY_MS = 30000/.test(html) && /function fallbackToPolling\(/.test(html) && /STREAM_TICK_DEBOUNCE_MS = 180/.test(html) && /visibilitychange/.test(html) && /closeDialogStream\('hidden'\)/.test(html))
check('end.committed 后清 live 并静默拉 durable（300ms 重试一次）', /function handleStreamEnd\(/.test(html) && /loadDialog\(\{ quiet: true \}\)/.test(html) && /setTimeout\(function \(\) \{ retry\(attempt \+ 1\); \}, 300\)/.test(html))
check('实时态 durable 兜底 8 秒、轮询态保持 2 秒', /STREAM_POLL_MS = 8000/.test(html) && /stream\.kind === 'live' \? STREAM_POLL_MS : DIALOG_POLL_MS/.test(html))
check('SSE 帧处理齐全（hello/start/assistant/reset/end/tick）', ['hello', 'start', 'assistant', 'reset', 'end', 'tick'].every(name => new RegExp("addEventListener\\('" + name + "'").test(html)))

/* ---------- 13.10 0.9.1：自诊断 + SSE 退避 + 抽屉硬化（真机 429 风暴/死点击加固） ---------- */
check('启动期异常红条：window.error/unhandledrejection + #panelDiag', /id = 'panelDiag'/.test(html) && /window\.addEventListener\('error'/.test(html) && /window\.addEventListener\('unhandledrejection'/.test(html) && /window\.__panelReportError/.test(html))
check('init 逐步隔离：safeStep 包住每个 init/render，单步失败不掐断后续', /function safeStep\(label, fn\)/.test(html) && /safeStep\('initNav', initNav\)/.test(html) && /safeStep\('initTodos', initTodos\)/.test(html) && /safeStep\('markState', markState\)/.test(html) && /__panelBootLog/.test(html))
check('SSE 退避：fallback 后 suppressUntil 期间 loadDialog 不再重连（429 风暴修复）', /s\.suppressUntil = Date\.now\(\) \+ STREAM_RETRY_MS/.test(html) && /if \(s\.suppressUntil && Date\.now\(\) < s\.suppressUntil\) return;/.test(html) && /s\.suppressUntil = 0;/.test(html))
check('窄屏遮罩硬化：初始化强制复位 drawer + mask hidden/aria', /safeStep\('resetDrawer'/.test(html) && /mask\.hidden = true; mask\.setAttribute\('aria-hidden', 'true'\)/.test(html) && /mask\.hidden = false; mask\.setAttribute\('aria-hidden', 'false'\)/.test(html))
check('临时自检已移除（避免生产页多一块调试面板）', !html.includes('runPanelSelfTest') && !html.includes('panelSelfTest'))

/* ---------- 13.11 0.9.2：composer 接官方模型（真实 chip/菜单/确认/权限只读） ---------- */
check('模型 chip 是真按钮（不是占位 span）', /id="modelChip"/.test(html) && /<button class="model" type="button" id="modelChip"/.test(html) && !/样式占位/.test(html) && !/DeepSeek V4\.1 Flash <b>Max<\/b>/.test(html))
check('模型菜单是 listbox（官方 catalog 分组 + 选中态 + Esc 关闭）', /id="modelMenu"[^>]*role="listbox"/.test(html) && /model-item/.test(html) && /aria-selected/.test(html) && /closeModelMenu\(\)/.test(html) && /event\.key === 'Escape'/.test(html))
check('模型切换走官方 selectModel + 写 token + 绑定会话 + 一次点击直接生效（0.9.7 去掉二次确认）', /api\/butler\/select-model/.test(html) && /x-butler-write-token/.test(html) && /applyModelSelection\(/.test(html) && /async function sendSelectModel\(selection\)/.test(html) && /reasoningEffort/.test(html) && !/openModelConfirm/.test(html))
check('模型目录读官方 modelCatalog/投影（不写死模型）', /api\/butler\/model-catalog/.test(html) && /currentSource/.test(html) && /projections/.test(html) && /modelDisplayName\(/.test(html))
check('权限徽标只读（无假下拉/假按钮；官方无切已有会话权限的远程方法）', /id="permBadge"[^>]*class="perm-ro"|class="perm-ro"[^>]*id="permBadge"/.test(html) && /权限由桌面端决定/.test(html) && !/权限设置（视觉占位）/.test(html) && !/id="permBadge"[^>]*<button/.test(html))
check('附件按钮明确禁用（本轮仅文本，无 hover 假象）', /id="attachBtn"/.test(html) && /本轮仅文本/.test(html) && /aria-disabled="true"/.test(html) && /\.add:disabled\{/.test(html) && /\.add:disabled:hover/.test(html))

/* ---------- 13.12 0.9.3：dialog 重建统一 + stream 兜底（真机换会话红条 hotfix） ---------- */
check('dialog 重建统一走 resetDialogState（页面无裸 state.dialog = { 赋值）', !/state\.dialog = \{/.test(html) && /function resetDialogState\(patch\)/.test(html) && /live: null/.test(html) && /stream: previous\.stream/.test(html))
check('resetDialogState 同时兜住 live 与 stream（不再漏字段）', /live: null,\s+stream: previous\.stream/.test(html) && /patch\.stream === null/.test(html) && /function freshDialogStream\(/.test(html))
check('stream 读取容错：dialogStreamOf + renderDialogHeader/轮询/可见性三处防御', /function dialogStreamOf\(/.test(html) && /dialogStreamOf\(\)\.kind = kind/.test(html) && /streamBadge\(\(state\.dialog\.stream && state\.dialog\.stream\.kind\) \|\| 'off'\)/.test(html) && /state\.dialog\.stream \|\| freshDialogStream\(\)/.test(html) && /dialogStreamOf\(\)\.suppressUntil = 0/.test(html))
check('会话选择器切会话：先关流再给全新 stream（本次触发点）', /closeDialogStream\('switch'\)/.test(html) && /resetDialogState\(\{ target: target, stream: null \}\)/.test(html))

/* ---------- 13.13 0.9.4：思考档位选择器（官方 reasoning.efforts） ---------- */
check('思考档位控件存在：当前模型 efforts 段 + 选项 + 选中态', /function effortsOfCurrent\(/.test(html) && /model-effort-item/.test(html) && /data-effort/.test(html) && /aria-selected/.test(html) && /思考档位 · /.test(html))
check('空 efforts 模型明确禁用（该模型不支持思考档位，不给假选项）', /model-effort-empty/.test(html) && /该模型不支持思考档位/.test(html) && /modelEfforts\.length === 0/.test(html))
check('chip 显示当前有效档位（显式 effort 优先，其次官方 defaultEffort）', /function effectiveEffortOf\(/.test(html) && /shownEffort/.test(html) && /reasoning\.defaultEffort/.test(html))
check('选档位走同一条写通道 + 一次点击直接生效（0.9.7 去掉二次确认，换档=重写模型选择）', /model-effort-item/.test(html) && /applyModelSelection\(current\.provider, current\.model, effort\)/.test(html) && /function applyModelSelection\(/.test(html) && !/把思考档位改成 /.test(html))
/* 0.9.6：档位段在菜单最上方（原来排在 27 个模型之后，被挤出滚动区，等于选不到）。 */
check('0.9.6 档位段排在模型列表之前（打开菜单第一眼可见）', html.indexOf("'思考档位 · '") > -1 && html.indexOf("'思考档位 · '") < html.indexOf('catalog.groups.forEach'))
/* 0.9.7：正文确认弹窗只服务于「发消息」，不再有模型/档位确认分支。 */
check('0.9.7 去掉模型/档位二次确认（确认框只剩发消息一条路径）', !/openModelConfirm/.test(html) && !/kind: 'model'/.test(html) && /id="confirmMask"/.test(html) && /function openSayConfirm\(/.test(html))

/* ---------- 13.14 永续常驻（页面侧）：状态恢复 / 未读 / 常驻时长 / 上下文预算 / 今日归档 ---------- */
check('恢复层纯函数块有起止标记且初始化时挂载 window.__dshhpState', /\/\* __DSHHP_STATE_BEGIN__ \*\//.test(html) && /\/\* __DSHHP_STATE_END__ \*\//.test(html) && /window\.__dshhpState = RESTORE_PURE/.test(html) && /const RESTORE_PURE = \{/.test(html))
check('storage 键统一 dshhp: 前缀（页 / 页签 / 会话 / 状态条 / 游标 / 滚动）', /const RESTORE_PREFIX = 'dshhp:'/.test(html) && /page: RESTORE_PREFIX \+ 'page'/.test(html) && /tab: RESTORE_PREFIX \+ 'tab'/.test(html) && /session: RESTORE_PREFIX \+ 'session'/.test(html) && /statusBar: RESTORE_PREFIX \+ 'statusBar'/.test(html) && /cursors: RESTORE_PREFIX \+ 'cursors'/.test(html) && /scroll: RESTORE_PREFIX \+ 'scroll'/.test(html))
check('纯函数覆盖序列化 / 校验 / 回退（页 · 页签 · 状态条 · 游标 · 滚动 · 会话）', ['restoreParsePage', 'restoreParseTab', 'restoreParseStatusBar', 'restoreParseCursors', 'restoreParseScroll', 'restoreResolveSession'].every(fn => new RegExp('function ' + fn + '\\(').test(html)) && /JSON\.parse/.test(html))
check('失效恢复目标回退默认并说明原因（restoreNote 常驻，不静默吞）', /id="restoreNote"/.test(html) && /function showRestoreNote\(/.test(html) && /已回退「大管家」/.test(html) && /已回退「对话」/.test(html) && /已回退自动绑定/.test(html) && /function restorePanelState\(/.test(html))
check('恢复层只依赖 id 约定（RESTORE_DOM 适配器，可在新 DOM 上复用）', /const RESTORE_DOM = \{/.test(html) && /thread: function \(\)/.test(html) && /sessionOptions: function \(\)/.test(html) && /currentTab: function \(\)/.test(html) && /function applyPendingScroll\(/.test(html))
check('恢复范围齐全：当前页 / 页签 / 会话 / 状态条展开 / 每会话滚动 / 对话游标', /restoreWrite\(RESTORE_KEYS\.page/.test(html) && /restoreWrite\(RESTORE_KEYS\.tab/.test(html) && /restoreWrite\(RESTORE_KEYS\.session/.test(html) && /restoreWrite\(RESTORE_KEYS\.statusBar/.test(html) && /restoreWrite\(RESTORE_KEYS\.scroll/.test(html) && /restoreWrite\(RESTORE_KEYS\.cursors/.test(html))
check('未读徽标：nav 大管家上有徽标 + 游标对比 + 切页/滚到底清零', /id="navUnread"/.test(html) && /function updateUnreadBadge\(/.test(html) && /function maybeMarkSeen\(/.test(html) && /RESTORE_PURE\.unread\(/.test(html) && /data-count/.test(html))
check('未读数据源缺失/游标未知不显示假值（直接 hidden）', /badge\.hidden = true/.test(html) && /cursor === null/.test(html) && /known !== true/.test(html) && /restoreUnreadBadge/.test(html))
check('未读窗口截断显示 N+（不把上限当真实总数）', /capped \? view\.count \+ '\+'/.test(html) && /窗口上限/.test(html))
check('常驻运行时长/重建次数来自 api/butler/continuity（404 显示未知）', /fetchJson\('api\/butler\/continuity'/.test(html) && /id="contUptime"/.test(html) && /id="contRebuild"/.test(html) && /function renderContinuity\(/.test(html) && /常驻 未知/.test(html) && /重建 未知/.test(html))
check('上下文 pill 来自 api/butler/context：>80% 变色、100% 或不可用降级未知', /fetchJson\('api\/butler\/context'/.test(html) && /id="pillContext"/.test(html) && /function contextPillView\(/.test(html) && /percent > 80 \? 'warn'/.test(html) && /percent >= 100/.test(html) && /'上下文 未知'/.test(html))
check('今日归档入口来自 api/butler/digest?days=1 + 只读浮层 + 无数据说明', /fetchJson\('api\/butler\/digest\?days=1'/.test(html) && /id="digestBtn"/.test(html) && /id="digestPanel"/.test(html) && /function renderDigest\(/.test(html) && /暂无归档/.test(html) && /digest 路由尚未加载/.test(html))
check('今日归档 counts=null 显示「—」（数据源不可用不冒充 0）', /rawCounts\[key\] !== null/.test(html) && /return value === null \? '—' : String\(value\)/.test(html) && /数据缺口：/.test(html))
check('新路由 404 只降级不刷屏（continuity/context 按未知渲染，digest 按暂无归档）', /state\.continuity = \{ kind: 'missing'/.test(html) && /state\.context = \{ kind: 'missing'/.test(html) && /state\.digest = \{ kind: 'missing'/.test(html) && /contUptime/.test(html) && !/alert\(/.test(html))
check('设置页列出三条新只读路由', /api\/butler\/continuity · api\/butler\/context · api\/butler\/digest/.test(html))
check('新路由按契约校验字段（available/firstBoundAt/uptimeMs/rebuildCount · used/limit · counts/items）', /available !== true/.test(html) && /uptimeMs/.test(html) && /rebuildCount/.test(html) && /payload\.used/.test(html) && /payload\.limit/.test(html) && /payload\.counts/.test(html) && /payload\.items/.test(html))

/* ---------- 13.15 1.2.0：中栏 = 同源 iframe 官方会话视图 + CSS 去壳 ---------- */
check('中栏官方视图容器（officialView / 备注行 / 重试）+ iframe 动态创建销毁入口',
  ['officialView', 'officialNote', 'officialNoteText', 'officialRetry'].every(id => html.includes('id="' + id + '"')) &&
  /class="official" id="officialView" hidden/.test(html) &&
  /function officialCreateFrame\(/.test(html) && /function officialDropFrame\(/.test(html))
check('官方 iframe 由 JS 指向同源根路径 "/"（相对解析，不引外部站）',
  /officialFrameUrl\(\)/.test(html) && /frame\.src = url/.test(html))
check('去壳选择器集中在一处常量 OFFICIAL_SHELL（官方私有类名是已知债）',
  /const OFFICIAL_SHELL = \{/.test(html) &&
  /\[class\*="_sidebarCol"\]/.test(html) && /\[class\*="_rightbarCol"\]/.test(html) &&
  /\[class\*="_centerCol"\]/.test(html) && /\[class\*="_frame"\]/.test(html) &&
  /\[class\*="_drawerMask"\]/.test(html) && /\[data-sidebar-toggle\]/.test(html) &&
  /\[data-conversation-scroll\]/.test(html))
check('去壳样式带唯一 id dshhp-shell-css（注入/移除都认它）',
  /styleId: 'dshhp-shell-css'/.test(html) && /doc\.getElementById\(OFFICIAL_SHELL\.styleId\)/.test(html) &&
  /OFFICIAL_HIDE_CSS/.test(html))
check('drift 从 gridTemplateColumns 首段实读，用负 margin + 加宽补偿（不改 grid 模板）',
  /function officialDriftOf\(/.test(html) &&
  /getComputedStyle\(frameEl\)\.gridTemplateColumns/.test(html) &&
  /margin-left', '-' \+ drift \+ 'px', 'important'/.test(html) &&
  /width', 'calc\(100% \+ ' \+ drift \+ 'px\)', 'important'/.test(html) &&
  /function officialApplyDrift\(/.test(html))
check('不改官方 grid-template-columns（行内模板是 React 的，改了中栏会缩）',
  /gridTemplateColumns =/.test(html) === false && /setProperty\('grid-template-columns'/.test(html) === false)
check('离开大管家页 / 切到轨迹 tab 时真正销毁 iframe（ensureFrame → dropFrame → removeChild）',
  /function officialEnsureFrame\(/.test(html) && /function officialDropFrame\(/.test(html) &&
  /frame\.parentNode\.removeChild\(frame\)/.test(html) &&
  /function officialRemoveInject\(/.test(html) &&
  /officialEnsureFrame\(\);\n\s*officialApplyMode\(\);/.test(html))
check('面板隐藏（visibilitychange）也销毁 iframe；回来重建并重新定位会话',
  /document\.addEventListener\('visibilitychange', function \(\) \{ officialEnsureFrame\(\); \}\)/.test(html) &&
  /officialBoot\(\{ rebuild: true \}\)/.test(html) &&
  /state\.official\.mode = 'loading'/.test(html) &&
  /OFFICIAL_REBUILD_TIMEOUT_MS = 25000/.test(html))
check('去除注入包含 <style> 移除 + frame 行内 margin/width 还原',
  /style\.parentNode\.removeChild\(style\)/.test(html) &&
  /frameEl\.style\.removeProperty\('margin-left'\)/.test(html) && /frameEl\.style\.removeProperty\('width'\)/.test(html) &&
  /removeAttribute\('data-dshhp-embed'\)/.test(html))
check('切会话：写 localStorage["dsh.sessions.current"] + 重载 iframe（官方无 URL 深链）',
  /const OFFICIAL_SESSION_KEY = 'dsh\.sessions\.current'/.test(html) &&
  /window\.localStorage\.setItem\(OFFICIAL_SESSION_KEY, JSON\.stringify\(\{ sessionId: sessionId \}\)\)/.test(html) &&
  /frame\.contentWindow\.location\.reload\(\)/.test(html) &&
  /function officialSwitchSession\(/.test(html))
check('切会话要校验官方是否真的切过去（data-conversation-session + 标题，失败如实说「切换未确认」）',
  /function officialConversationSessionId\(/.test(html) && /data-conversation-session/.test(html) &&
  /shown === target/.test(html) && /title\.indexOf\(expectedTitle\) !== -1/.test(html) &&
  /切换未确认/.test(html) && !/切换成功（未校验）/.test(html))
check('首次加载自动定位到绑定/恢复的会话（官方欢迎页不算正常，会写 localStorage + 重载 + 校验）',
  /function officialDesiredSessionId\(/.test(html) && /function officialAimAt\(/.test(html) &&
  /function officialAlignMaybe\(/.test(html) && /alignState/.test(html) &&
  /官方视图未指向会话，正在定位到/.test(html) && /官方视图未指向任何会话/.test(html) &&
  /if \(state\.official && state\.official\.mode === 'live'\) officialAlignMaybe\(\)/.test(html) &&
  /OFFICIAL_ALIGN_TIMEOUT_MS = 25000/.test(html) && /官方视图没有指向绑定会话/.test(html))
check('8 秒超时 + 加载失败降级回自绘对话流并写明原因 + 可重试',
  /OFFICIAL_READY_TIMEOUT_MS = 8000/.test(html) && /function officialFallback\(/.test(html) &&
  /已回退自绘对话流/.test(html) && /官方会话视图 '/.test(html) && /秒内未就绪/.test(html) &&
  /id="officialRetry"/.test(html) && /正在重试加载官方会话视图/.test(html))
check('真机自检写进 <html data-dshhp-*>（origin / iframe src / 模式 / 降级原因 / 可见输入框数）',
  /data-dshhp-origin/.test(html) && /data-dshhp-frame-src/.test(html) && /data-dshhp-official/.test(html) &&
  /data-dshhp-inputs/.test(html) && /\[dshhp-official\] 现场异常/.test(html) && /console\.error/.test(html))
check('唯一输入入口矩阵：live 官方 composer / loading 自绘 composer / fallback 自绘（三态都不许 0 输入框）',
  /composerAllowed = mode === 'fallback' \|\| mode === 'loading'/.test(html) &&
  /composer\.hidden = !composerAllowed/.test(html) && /data-dshhp-inputs/.test(html) &&
  /官方会话视图没有渲染出可用的底部输入栏/.test(html))
check('桌面壳 dsh-app: 判定为不支持 iframe，直接走自绘（不再白等 25s）',
  /function officialProtocolSupportsIframe\(/.test(html) && /function officialProtocolSupported\(/.test(html) &&
  /String\(protocol\) === 'http:' \|\| String\(protocol\) === 'https:'/.test(html) &&
  /官方 boot 由 Electron preload 只在主框架注入/.test(html) &&
  /if \(!officialProtocolSupportsIframe\(\)\) \{[\s\S]{0,200}officialFallback/.test(html))
check('自绘流 Markdown 渲染：先 esc 后解析（防 <img onerror>），支持粗体/斜体/code/围栏/标题/列表/引用/链接',
  /function mdLite\(/.test(html) && /function mdInline\(/.test(html) &&
  /const escaped = esc\(raw\)/.test(html) && /window\.__dshhpMarkdown = mdLite/.test(html) &&
  html.includes("'<strong>$1</strong>'") && html.includes("'<em>$1</em>'") &&
  /md-code/.test(html) && /md-quote/.test(html) && /md-h/.test(html))
check('去壳规则不藏官方底部输入栏 / 统计行（只藏 sidebar / rightbar / drawerMask）',
  /\[data-composer-input\]/.test(html) &&
  !/hide: \[[\s\S]{0,600}(composer|bottom|stats)/i.test(html) &&
  !/composer[^}]{0,40}display: ?none !important/i.test(html))
check('宽度断点不藏官方视图 / 官方底部栏（≤980 / ≤1200 只收右栏与统计，不动 .official）',
  !/@media \(max-width:980px\)\{[\s\S]{0,600}\.official/.test(html) &&
  !/@media \(max-width:1200px\)\{[\s\S]{0,600}\.official/.test(html) &&
  /\.official-frame\{flex:1 1 auto/.test(html))
check('重建态是轻量加载而非降级（idle=暂停；loading=加载行；超预算才降级）',
  /mode === 'idle'/.test(html) && /官方视图暂停/.test(html) &&
  /正在连接桌面端会话…/.test(html))
check('真机诊断落 localStorage["dshhp:diag"]（origin/frame-src/mode/reason/inputs/frame 现场，不含 token）',
  /dshhp:diag:last/.test(html) && /function officialDiagRecord\(/.test(html) && /function officialDiagAppend\(/.test(html) &&
  /\[3000, 8000, 25000\]/.test(html) && /officialRedactUrl/.test(html) &&
  /frameInfo\.readyState/.test(html) && /frameInfo\.composerRect/.test(html) && /frameInfo\.rootNodes/.test(html) &&
  /hasDshDesktopBoot/.test(html) && /hasBootGlobal/.test(html) && /protocolSupported/.test(html) &&
  !/localStorage\.setItem\('dshhp:diag'[\s\S]{0,200}token/i.test(html))
check('composer 可用性按 rect 判（有宽高 + 在上半可视区），不是只看 DOM 存在',
  /function officialComposerRect\(/.test(html) && /function officialComposerVisible\(/.test(html) &&
  /rect\.w > 0 && rect\.h > 0 && rect\.top >= 0/.test(html))
check('去壳注入自检：注入后 composer 不可见 → 整份回滚（宁可留官方外壳也不丢输入框）',
  /composerWasVisible/.test(html) && /reverted:composer/.test(html) && /officialRemoveInject\(\);\n\s*state\.official\.injectState = 'reverted:composer'/.test(html))
check('降级态强制保证自绘 composer 可见（hidden 属性清零，最后一道输入入口）',
  /composer\.removeAttribute\('hidden'\);\n\s*composer\.hidden = false;/.test(html) && /function ownComposerVisible\(/.test(html))
check('同源判定兼容 origin="null"（退回 协议+//+host 比较，不直接判死）',
  /function officialOriginKey\(/.test(html) && /origin !== '' && origin !== 'null'/.test(html) &&
  /officialOriginKey\(new URL\(url, location\.href\)\) === key/.test(html))
check('无双 composer：官方 iframe 自带输入框 → 自绘 composer 只在 loading / 降级出现',
  /<div class="composer" id="composerDock" hidden>/.test(html) &&
  /composerAllowed = mode === 'fallback' \|\| mode === 'loading'/.test(html) &&
  /composer\.hidden = !composerAllowed/.test(html) &&
  /const composer = \$\('#composerDock'\)/.test(html) && (html.match(/<textarea\b/g) || []).length === 1 &&
  /官方 iframe 自带 composer/.test(html))
check('live 显示 iframe / 隐藏自绘对话流；加载中与降级反之',
  /function officialApplyMode\(/.test(html) &&
  /const liveTab = mode === 'live' && state\.page === 'butler'/.test(html) &&
  /view\.hidden = !liveTab/.test(html) && /thread\.hidden = liveTab/.test(html) &&
  /id="viewModeTag"/.test(html) && /降级 · 自绘对话/.test(html))
check('恢复层适配 iframe：滚动容器 live 时取官方 [data-conversation-scroll]',
  /thread: function \(\) \{[\s\S]{0,400}officialScrollEl\(\)/.test(html) &&
  /「当前可见会话视图的 scrollTop」/.test(html) &&
  /if \(live && !officialScrollEl\(\)\) return;/.test(html))
check('未读语义重定义：官方视图可见 = 正在看 → 直接清零（不再依赖自绘列表贴底）',
  /if \(officialViewVisible\(\)\) \{ markDialogSeen\(\); return; \}/.test(html) &&
  /if \(officialViewVisible\(\)\) maybeMarkSeen\(\)/.test(html))
check('去壳私有类名依赖留 ponytail 注释说明已知债与兜底',
  /ponytail: 去壳依赖官方 CSS module 后缀/.test(html) && /官方升级会碎/.test(html) && /drift 用实读兜底/.test(html))
check('官方视图调试/自检入口 window.__dshhpOfficial（不暴露 token）',
  /window\.__dshhpOfficial = \{/.test(html) && !/__dshhpOfficial[\s\S]{0,800}token/.test(html))
check('body.dataset 标记视图模式（无头自检用）', /setDatasetFlag\('official'/.test(html))
check('官方 iframe 文档标记 data-dshhp-embed（便于识别注入态）', /setAttribute\('data-dshhp-embed'/.test(html))

/* ---------- 汇总 ---------- */
const failed = checks.filter(c => !c.ok)
const pluginRoot = resolve(dirname(self), '..')
const relFile = abs.startsWith(pluginRoot + sep)
  ? abs.slice(pluginRoot.length + 1).split(sep).join('/')
  : abs
const filesMeta = {
  'index.html': { bytes: Buffer.byteLength(markup, 'utf8'), sha256: createHash('sha256').update(Buffer.from(markup, 'utf8')).digest('hex') },
  'index.css': { bytes: Buffer.byteLength(cssText, 'utf8'), sha256: createHash('sha256').update(Buffer.from(cssText, 'utf8')).digest('hex') },
  'index.js': { bytes: Buffer.byteLength(jsText, 'utf8'), sha256: createHash('sha256').update(Buffer.from(jsText, 'utf8')).digest('hex') },
}
const summary = { file: relFile, files: filesMeta, bytes, sha256, checks: checks.length, failed: failed.length, pass: failed.length === 0, results: checks }
if (jsonAt) await writeFile(jsonAt, JSON.stringify(summary, null, 2), 'utf8')

const padName = s => String(s).padEnd(46, ' ')
process.stdout.write('\n== check-page: ' + abs + ' ==\n')
process.stdout.write('bytes=' + bytes + ' sha256=' + sha256 + '\n')
for (const c of checks) {
  process.stdout.write((c.ok ? 'PASS ' : 'FAIL ') + padName(c.name) + (c.detail ? '  ' + c.detail : '') + '\n')
}
process.stdout.write('\nresult: ' + (summary.pass ? 'PASS' : 'FAIL') + ' (' + (checks.length - failed.length) + '/' + checks.length + ')\n')
process.exit(summary.pass ? 0 : 1)
