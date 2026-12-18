import { WRITE_TOKEN_HEADER, readHeader, tokenMatches } from './butler-write.js'
import { readJsonWriteRequest, writeJson } from './http-write.js'
import { ROUTE_BODY_MAX_BYTES, buildButlerRoute, fallbackButlerRoute, planRoutePrefsUpdate, readRoutePrefs, writeRoutePrefs } from './route-prefs.js'
import { FRP_BODY_MAX_BYTES, buildFrpSnapshot, planFrpTargetsUpdate, readFrpTargets, writeFrpTargets } from './frp-targets.js'

/** Validate the common request envelope and page token before accessing either store. */
async function readSettingsWrite(req, res, deps, limit, unavailable) {
  const envelope = await readJsonWriteRequest(req, limit)
  if (envelope.ok !== true) {
    writeJson(res, envelope.status, { ok: false, code: envelope.code, reason: envelope.reason }, envelope.extra)
    return
  }
  const token = typeof deps.writeToken === 'function' ? deps.writeToken() : ''
  if (typeof token !== 'string' || token === '') {
    writeJson(res, 503, { ok: false, code: unavailable, reason: '写通道 token 未就绪：稍后重试' })
    return
  }
  const given = readHeader(req.headers, WRITE_TOKEN_HEADER)
  if (typeof given !== 'string' || given === '') {
    writeJson(res, 401, {
      ok: false,
      code: 'write-token-missing',
      reason: '缺少写通道 token 请求头（x-butler-write-token）：重启 DSH 后重新加载页面',
    })
    return
  }
  if (!tokenMatches(given, token)) {
    writeJson(res, 401, { ok: false, code: 'write-token-invalid', reason: '写通道 token 不正确：拒绝写操作' })
    return
  }
  return envelope
}

/**
 * 设备目录：interconnect 的实时 peers + 载波配置里的 peer 名（去重）。
 * POST 用它校验「未知设备」；GET 也用来保证载波没起来时设备行仍可列出。
 *
 * @param {object} deps route 依赖
 * @returns {string[]} 设备名（可能为空：两个来源都没就绪）
 */
function deviceCatalogOf(deps) {
  const names = []
  const push = (name) => {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (trimmed !== '' && !names.includes(trimmed)) names.push(trimmed)
  }
  try {
    const interconnect = typeof deps.interconnect === 'function' ? deps.interconnect() : deps.interconnect
    if (interconnect && typeof interconnect.peers === 'function') {
      const rows = interconnect.peers()
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row && typeof row === 'object') push(row.instanceId)
        }
      }
    }
  } catch {
    /* 读不到就只用配置来源；POST 的校验会因此更严格，但不会误放行 */
  }
  for (const name of Array.isArray(deps.configuredDevices) ? deps.configuredDevices : []) push(name)
  return names
}

/**
 * 取一次路线快照（GET/HEAD 用）：偏好文件 + 承载实时状态 + interconnect 拓扑。
 *
 * @param {object} deps route 依赖
 * @returns {Promise<object>} `buildButlerRoute` 的响应体
 */
async function buildRouteSnapshot(deps) {
  const prefsResult = await readRoutePrefs({ root: deps.root })
  let carrierStatus = null
  try {
    const carrier = typeof deps.carrier === 'function' ? deps.carrier() : deps.carrier
    carrierStatus = carrier && typeof carrier.status === 'function' ? carrier.status() : null
  } catch {
    carrierStatus = null
  }
  let interconnect = null
  try {
    interconnect = typeof deps.interconnect === 'function' ? deps.interconnect() : deps.interconnect
  } catch {
    interconnect = null
  }
  return buildButlerRoute({
    prefsResult,
    carrierStatus,
    carrierConfigured: deps.carrierConfigured === true,
    configuredDevices: deps.configuredDevices,
    interconnect,
    now: Date.now(),
  })
}

/**
 * 处理 `POST api/butler/route`：校验 → 原子写 route-prefs.json → 让承载按新偏好重连。
 *
 * 鉴权沿用写通道的 per-process token（只注入页面 HTML，不进任何 JSON/日志/报告）；
 * 但**不要求** `butler.allowWrite` —— 路线偏好是网络设置，不是对话写入。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps route 依赖
 * @returns {Promise<void>}
 */
async function handleButlerRouteWrite(req, res, deps) {
  const envelope = await readSettingsWrite(req, res, deps, ROUTE_BODY_MAX_BYTES, 'route-write-unavailable')
  if (!envelope) return
  const knownDevices = deviceCatalogOf(deps)
  if (knownDevices.length === 0) {
    writeJson(res, 503, {
      ok: false,
      code: 'no-devices',
      reason: '读不到设备目录（interconnect 与载波都没就绪）：稍后重试',
    })
    return
  }
  const current = await readRoutePrefs({ root: deps.root })
  const planned = planRoutePrefsUpdate(current.prefs, envelope.value, { knownDevices })
  if (planned.ok !== true) {
    writeJson(res, planned.status, { ok: false, code: planned.code, reason: planned.reason })
    return
  }
  const written = await writeRoutePrefs(planned.next, { root: deps.root })
  if (written.ok !== true) {
    try {
      deps.logger?.warn?.(new Error(written.reason))
    } catch {
      /* 日志失败不影响响应 */
    }
    writeJson(res, 500, { ok: false, code: 'route-write-failed', reason: '路线偏好写盘失败（详见 DSH 宿主日志）' })
    return
  }
  // 让承载层按新偏好重连：异步执行，响应先回（隧道启动可能耗时，别把请求拖住）。
  let applyMode = 'none'
  try {
    const carrier = typeof deps.carrier === 'function' ? deps.carrier() : deps.carrier
    if (carrier && typeof carrier.applyRoutePrefs === 'function') {
      const targets = planned.defaultChanged ? null : planned.touched
      Promise.resolve(carrier.applyRoutePrefs(targets)).catch((error) => {
        try {
          deps.logger?.warn?.(error instanceof Error ? error : new Error(String(error)))
        } catch {
          /* ignore */
        }
      })
      applyMode = 'async'
    }
  } catch {
    /* 承载层不可用也不影响偏好落盘 */
  }
  writeJson(res, 200, {
    ok: true,
    preference: planned.next,
    changed: planned.changed,
    touched: planned.touched,
    defaultChanged: planned.defaultChanged,
    apply: applyMode,
  })
}

/**
 * Answer `GET|HEAD|POST /dsh-html-panel/api/butler/route` (1.2.0).
 *
 * 组合路由：GET/HEAD 是只读快照（每台设备的当前实际路线/健康/延迟/偏好/可选 mode），
 * POST 是唯一的偏好写盘点（只写 `$DSH_HOME/dsh-html-panel/route-prefs.json`）。
 * 读失败不抛 HTML：GET 折叠成同契约兜底，POST 全部结构化 4xx/5xx。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps route 依赖
 * @returns {Promise<void>}
 */
export async function handleButlerRouteRequest(req, res, deps) {
  if (req.method === 'POST') {
    try {
      await handleButlerRouteWrite(req, res, deps)
    } catch (error) {
      try {
        deps.logger?.warn?.(error instanceof Error ? error : new Error(String(error)))
      } catch {
        /* 日志失败不影响响应 */
      }
      if (!res.headersSent) {
        writeJson(res, 500, { ok: false, code: 'route-write-failed', reason: '路线偏好写入失败（详见 DSH 宿主日志）' })
      } else {
        res.end()
      }
    }
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeJson(res, 405, {
      ok: false,
      code: 'method-not-allowed',
      reason: '路线端点只接受 GET / HEAD / POST',
    }, { allow: 'GET, HEAD, POST' })
    return
  }
  try {
    const body = await buildRouteSnapshot(deps)
    if (req.method === 'HEAD') {
      res.statusCode = 200
      res.end()
      return
    }
    writeJson(res, 200, body)
  } catch (error) {
    try {
      deps.logger?.warn?.(error instanceof Error ? error : new Error(String(error)))
    } catch {
      /* 日志失败不影响响应 */
    }
    if (req.method === 'HEAD') {
      res.statusCode = 200
      res.end()
      return
    }
    if (!res.headersSent) writeJson(res, 200, fallbackButlerRoute('路线快照生成失败（详见 DSH 宿主日志）'))
    else res.end()
  }
}

/**
 * 处理 `POST api/butler/frp`：校验 → 原子写 frp-targets.json → 让承载层按新目标重连。
 *
 * 鉴权同路线偏好：per-process 写通道 token（不要求 `butler.allowWrite`，因为这是网络设置）。
 * 目标变了才触发重连；响应先回（重连异步，`apply:"async"`），不拖住请求。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps frp 依赖
 * @returns {Promise<void>}
 */
async function handleButlerFrpWrite(req, res, deps) {
  const envelope = await readSettingsWrite(req, res, deps, FRP_BODY_MAX_BYTES, 'frp-write-unavailable')
  if (!envelope) return
  const knownDevices = Array.isArray(deps.configuredDevices) ? deps.configuredDevices : []
  if (knownDevices.length === 0) {
    writeJson(res, 503, {
      ok: false,
      code: 'no-devices',
      reason: '载波配置（config.irohLink.peers）里没有任何设备：先在 cordis.patch.yml 配好 peer，再用设置页填 frp 目标',
    })
    return
  }
  const current = await readFrpTargets({ root: deps.root })
  const planned = planFrpTargetsUpdate(current.targets, envelope.value, { knownDevices })
  if (planned.ok !== true) {
    writeJson(res, planned.status, { ok: false, code: planned.code, reason: planned.reason })
    return
  }
  const written = await writeFrpTargets(planned.next, { root: deps.root })
  if (written.ok !== true) {
    try {
      deps.logger?.warn?.(new Error(written.reason))
    } catch {
      /* 日志失败不影响响应 */
    }
    writeJson(res, 500, { ok: false, code: 'frp-write-failed', reason: 'frp 目标覆盖写盘失败（详见 DSH 宿主日志）' })
    return
  }
  let applyMode = 'none'
  if (planned.changed && planned.touched.length > 0) {
    try {
      const carrier = typeof deps.carrier === 'function' ? deps.carrier() : deps.carrier
      if (carrier && typeof carrier.applyFrpTargets === 'function') {
        Promise.resolve(carrier.applyFrpTargets(planned.touched)).catch((error) => {
          try {
            deps.logger?.warn?.(error instanceof Error ? error : new Error(String(error)))
          } catch {
            /* ignore */
          }
        })
        applyMode = 'async'
      }
    } catch {
      /* 承载层不可用也不影响目标落盘 */
    }
  }
  writeJson(res, 200, {
    ok: true,
    targets: planned.next.targets,
    changed: planned.changed,
    touched: planned.touched,
    apply: applyMode,
  })
}

/**
 * Answer `GET|HEAD|POST /dsh-html-panel/api/butler/frp` (1.4.0).
 *
 * GET/HEAD 返回每个已配置 peer 的 configured（cordis.patch.yml）/ override（本文件）/
 * effective 目标；POST 只写 `$DSH_HOME/dsh-html-panel/frp-targets.json`。读失败折叠成
 * 结构化快照，不抛 HTML。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {object} deps frp 依赖
 * @returns {Promise<void>}
 */
export async function handleButlerFrpRequest(req, res, deps) {
  if (req.method === 'POST') {
    try {
      await handleButlerFrpWrite(req, res, deps)
    } catch (error) {
      try {
        deps.logger?.warn?.(error instanceof Error ? error : new Error(String(error)))
      } catch {
        /* 日志失败不影响响应 */
      }
      if (!res.headersSent) {
        writeJson(res, 500, { ok: false, code: 'frp-write-failed', reason: 'frp 目标保存失败（详见 DSH 宿主日志）' })
      } else {
        res.end()
      }
    }
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeJson(res, 405, {
      ok: false,
      code: 'method-not-allowed',
      reason: 'frp 目标端点只接受 GET / HEAD / POST',
    }, { allow: 'GET, HEAD, POST' })
    return
  }
  let targetsResult = { targets: {}, source: 'missing', fallback: true }
  try {
    targetsResult = await readFrpTargets({ root: deps.root })
  } catch {
    targetsResult = { targets: {}, source: 'unreadable', fallback: true, reason: '读取 frp 目标覆盖失败' }
  }
  const body = buildFrpSnapshot({
    targetsResult,
    configuredPeers: deps.configuredPeers,
    now: Date.now(),
  })
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.end()
    return
  }
  writeJson(res, 200, body)
}
