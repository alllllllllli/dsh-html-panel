/**
 * Write one JSON response onto a raw handler's `ServerResponse`.
 * @param res - Node response owned by the action handler.
 * @param status - HTTP status code.
 * @param body - JSON-serializable payload (never a stack trace).
 * @param extraHeaders - additional response headers (e.g. `allow`).
 */
export function writeJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    ...extraHeaders,
  })
  res.end(text)
}

/**
 * Reject a request whose `Origin` names another host. Same-origin `fetch` from
 * the panel always sends the DSH origin; a foreign page cannot send a matching
 * one. A request without `Origin` (curl, tests) is allowed — it is not a
 * browser cross-site write.
 * @param req - Node request.
 * @returns a human reason, or undefined when the origin is acceptable.
 */
export function originRejection(req) {
  const raw = req.headers.origin
  if (typeof raw !== 'string' || raw === '') return undefined
  const host = req.headers.host
  let originHost
  try {
    originHost = new URL(raw).host
  } catch {
    return '请求来源（Origin）不是合法 URL'
  }
  if (typeof host !== 'string' || originHost !== host) {
    return '拒绝跨站来源（Origin 与 Host 不一致）'
  }
  return undefined
}

/**
 * Read one JSON body for a write route, with the same validate-before-act
 * ordering as the action endpoint: method → origin → content-type → size →
 * JSON object. Never returns a stack trace or echoes the body.
 *
 * @param {import('node:http').IncomingMessage} req - Node request.
 * @param {number} maxBytes - body ceiling; larger is a 413.
 * @returns {Promise<{ok:true, value:unknown} | {ok:false, status:number, code:string, reason:string, extra?:object}>}
 */
export async function readJsonWriteRequest(req, maxBytes) {
  if (req.method !== 'POST') {
    return { ok: false, status: 405, code: 'method-not-allowed', reason: '该写通道只接受 POST', extra: { allow: 'POST' } }
  }
  const originReason = originRejection(req)
  if (originReason !== undefined) {
    return { ok: false, status: 403, code: 'origin-rejected', reason: originReason }
  }
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
  if (!contentType.startsWith('application/json')) {
    return { ok: false, status: 415, code: 'unsupported-media-type', reason: '请求必须是 application/json' }
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > maxBytes) {
        return { ok: false, status: 413, code: 'body-too-large', reason: '请求体超过 ' + maxBytes + ' 字节' }
      }
      chunks.push(chunk)
    }
  } catch {
    return { ok: false, status: 400, code: 'body-read-failed', reason: '读取请求体失败' }
  }
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return { ok: false, status: 400, code: 'bad-json', reason: '请求体不是合法 JSON' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: 'bad-body', reason: '请求体必须是 JSON 对象' }
  }
  return { ok: true, value: parsed }
}
