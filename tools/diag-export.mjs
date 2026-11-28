#!/usr/bin/env node
/**
 * tools/diag-export.mjs —— 把面板页写在 localStorage["dshhp:diag"] 的真机诊断读出来、落盘成日志。
 *
 * 背景：真机是 Electron 窗口，没有 CDP 调试端口，主人也不会去开 devtools；
 * 页面唯一能留下的现场就是自己的 localStorage。Chromium/Electron 的 localStorage
 * 落在 `<profile>/Local Storage/leveldb/*.log|*.ldb`（LevelDB），键值以明文（UTF-8 单字节）
 * 存在记录里，所以可以离线扫出来。
 *
 * 用法：
 *   node tools/diag-export.mjs                 # 自动找 Electron profile，写默认落盘位置
 *   node tools/diag-export.mjs --profile <dir> # 指定 Electron/Chromium user-data 目录
 *   node tools/diag-export.mjs --out <file>    # 指定落盘文件
 *   node tools/diag-export.mjs --dump-keys     # 只打印找到的 dshhp:* 键（验证 profile 可读）
 *   node tools/diag-export.mjs --json          # 额外打印汇总 JSON
 *
 * 默认落盘：$DSH_HOME/dsh-html-panel/diag/<YYYY-MM-DD>.log（DSH_HOME 缺省 ~/.dsh）。
 * 只追加、按「时间 + tag」去重、每行一条 JSON；页面侧已限长（≤24 条 / ≤12KB），不含 token。
 *
 * 退出码：找到并写出 ≥1 条 = 0；读不到（profile 里没有 dshhp:diag）= 3。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, appendFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
const argOf = (name, dflt) => {
  const at = args.indexOf('--' + name)
  return at >= 0 ? args[at + 1] : dflt
}
const has = name => args.includes('--' + name)

const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const nowDate = new Date()
const today = nowDate.getFullYear() + '-' + String(nowDate.getMonth() + 1).padStart(2, '0') + '-' + String(nowDate.getDate()).padStart(2, '0')
const defaultOut = path.join(DSH_HOME, 'dsh-html-panel', 'diag', today + '.log')
const OUT = argOf('out', defaultOut)

/** 默认 profile 候选：DSH Desktop 的 Electron userData（实测 `dsh-app://app` 就存这里）。 */
function defaultProfiles() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const candidates = [
    path.join(appData, '@deepseek-ai', 'dsh-desktop'),
    path.join(appData, '@deepseek-ai'),
    path.join(appData, 'DeepSeek Harness'),
    path.join(appData, 'deepseek-harness-desktop')
  ]
  return candidates.filter(candidate => existsSync(candidate))
}

/** 在 profile 目录下递归找 Local Storage/leveldb（Electron 可能在 Partitions/ 子目录里）。 */
function findLevelDbs(root, out = [], depth = 0) {
  if (depth > 4) return out
  let entries
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const full = path.join(root, entry.name)
    if (entry.name === 'leveldb' && /Local Storage$/i.test(path.dirname(full))) { out.push(full); continue }
    findLevelDbs(full, out, depth + 1)
  }
  return out
}

/** 从记录里按标记取一个 JSON 值（括号配平 + 字符串转义感知；字节用 latin1 读，JSON 里非 ASCII 也能原样截取）。 */
function balancedJsonAt(latin, start) {
  const open = latin[start]
  if (open !== '[' && open !== '{') return ''
  const close = open === '[' ? ']' : '}'
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < latin.length && i - start < 24000; i += 1) {
    const ch = latin[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return latin.slice(start, i + 1)
    }
  }
  return ''
}

/**
 * Chromium 新版 LocalStorage：**键**是 UTF-8 单字节，**值**是 UTF-16LE，且值起始字节偏移
 * 不一定是偶数 —— 所以不能整文件 utf16 解码。做法：在 latin1 视图里定位键，
 * 再从键后面几十字节内找「{ 或 [ 后面紧跟 \0」的 UTF-16LE JSON 起点（找不到就当单字节 UTF-8），
 * 从该偏移切片解码后再做括号配平。
 */
function findJsonStart(buf, from) {
  const limit = Math.min(buf.length - 3, from + 128)
  for (let i = from; i < limit; i += 1) {
    const ch = buf[i]
    if (ch !== 0x7b && ch !== 0x5b) continue
    if (buf[i + 1] === 0x00) return { offset: i, encoding: 'utf16le' }
    return { offset: i, encoding: 'latin1' }
  }
  return null
}

function collectJsonValues(buf, marker, bucket) {
  const latin = buf.toString('latin1')
  let from = 0
  while (true) {
    const at = latin.indexOf(marker, from)
    if (at < 0) break
    from = at + marker.length
    const start = findJsonStart(buf, at + marker.length)
    if (!start) continue
    const slice = buf.subarray(start.offset, Math.min(buf.length, start.offset + 32000))
    const text = start.encoding === 'utf16le' ? slice.toString('utf16le') : slice.toString('latin1')
    const json = balancedJsonAt(text, 0)
    if (!json) continue
    try {
      const parsed = JSON.parse(json)
      if (Array.isArray(parsed)) bucket.push(...parsed)
      else if (parsed && typeof parsed === 'object') bucket.push(parsed)
    } catch { /* 半截记录（旧值被覆盖）直接跳过 */ }
  }
}

/** 扫一个 leveldb 目录里的所有 .log/.ldb，按 marker 抓记录。返回 { records, keys }。 */
function extractFromLevelDir(dir) {
  const records = []
  const keys = []
  let files = []
  try { files = readdirSync(dir) } catch { return { records, keys } }
  for (const name of files) {
    if (!/\.(log|ldb)$/i.test(name)) continue
    let buf
    try { buf = readFileSync(path.join(dir, name)) } catch { continue }
    const latin = buf.toString('latin1')
    for (const match of latin.matchAll(/dshhp:(diag:last|diag|[A-Za-z]+)/g)) {
      const key = 'dshhp:' + match[1]
      if (keys.indexOf(key) === -1) keys.push(key)
    }
    // dshhp:diag（数组）在前、dshhp:diag:last（单条）在后；两者都会命中前缀，去重交给上层。
    collectJsonValues(buf, 'dshhp:diag:last', records)
    collectJsonValues(buf, 'dshhp:diag', records)
  }
  return { records, keys }
}

function main() {
  const explicit = argOf('profile')
  const profiles = explicit ? [explicit] : defaultProfiles()
  if (profiles.length === 0) {
    process.stdout.write('没找到 Electron profile（可用 --profile <user-data 目录> 指定）\n')
    return 3
  }
  const records = []
  const seen = new Set()
  const keysFound = new Set()
  const scanned = []
  for (const profile of profiles) {
    for (const dir of findLevelDbs(profile)) {
      scanned.push(dir)
      const got = extractFromLevelDir(dir)
      for (const key of got.keys) keysFound.add(key)
      for (const record of got.records) {
        if (!record || typeof record !== 'object' || typeof record.at !== 'string') continue
        const sig = record.at + '|' + String(record.tag || '')
        if (seen.has(sig)) continue
        seen.add(sig)
        records.push(record)
      }
    }
  }
  records.sort((a, b) => String(a.at).localeCompare(String(b.at)))
  const summary = {
    profiles, leveldbs: scanned, keys: [...keysFound].sort(),
    records: records.length,
    out: OUT,
    modes: records.reduce((acc, record) => { acc[record.mode] = (acc[record.mode] || 0) + 1; return acc }, {}),
    inputs: records.map(record => record.inputs)
  }
  if (has('dump-keys') || has('json')) process.stdout.write(JSON.stringify(summary, null, 2) + '\n')
  else process.stdout.write('scanned leveldb: ' + scanned.length + ' 个；找到键：' + ([...keysFound].join(', ') || '无') + '\n')
  if (has('dump-keys')) return keysFound.size > 0 ? 0 : 3
  if (records.length === 0) {
    process.stdout.write('没有 dshhp:diag 记录（确认面板页已在真机跑过 3 秒以上；或换 --profile）\n')
    return 3
  }
  mkdirSync(path.dirname(OUT), { recursive: true })
  const existing = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  const lines = []
  for (const record of records) {
    const sig = '[' + record.at + '] [' + String(record.tag || '') + '] '
    if (existing.includes(sig)) continue
    lines.push(sig + JSON.stringify(record))
  }
  if (lines.length > 0) appendFileSync(OUT, lines.join('\n') + '\n', 'utf8')
  process.stdout.write('诊断记录 ' + records.length + ' 条（新增 ' + lines.length + ' 行）\n')
  process.stdout.write('落盘：' + OUT + '\n')
  return 0
}

process.exit(main())
