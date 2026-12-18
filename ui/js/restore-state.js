/* =====================================================================
 * 永续常驻 · 面板状态恢复层（纯函数部分；DOM 适配见后面的 RESTORE_DOM）
 *
 * 只放**不碰 DOM、不碰网络**的序列化 / 校验 / 回退 / 展示口径函数：
 *   - localStorage 键统一前缀 dshhp:（见 RESTORE_KEYS）；
 *   - 恢复目标失效（页 / 页签 / 会话不在清单）→ 回退默认值并给出人话原因，不静默吞；
 *   - 未读计数 = 「上次看到的对话游标（最大事件 seq）」与最新对话窗口的差；
 *   - continuity / context / digest 三条路由的展示口径与降级文案。
 * 测试用：tools/state-restore.test.mjs 会抽取 __DSHHP_STATE_BEGIN__..
 * __DSHHP_STATE_END__ 之间的代码在 node 里执行，因此这一段**不得**引用
 * window/document/state/$ 等页面全局（最后只在 window 上挂一个只读入口）。
 * ===================================================================== */
/* __DSHHP_STATE_BEGIN__ */
const RESTORE_PREFIX = 'dshhp:';
/** 恢复层用到的全部 storage 键（前缀统一，键名固定，测试按这些断言）。 */
const RESTORE_KEYS = {
  page: RESTORE_PREFIX + 'page',
  tab: RESTORE_PREFIX + 'tab',
  session: RESTORE_PREFIX + 'session',
  statusBar: RESTORE_PREFIX + 'statusBar',
  cursors: RESTORE_PREFIX + 'cursors',
  scroll: RESTORE_PREFIX + 'scroll'
};
const RESTORE_PAGES = ['butler', 'tasks', 'cluster', 'memory', 'settings'];
const RESTORE_TABS = ['dialogue', 'trajectory'];
const RESTORE_REASON_MAX = 120;

function restoreClip(text, max) {
  const value = String(text === null || text === undefined ? '' : text);
  const limit = Number.isFinite(max) && max > 0 ? max : RESTORE_REASON_MAX;
  return value.length > limit ? value.slice(0, limit) + '…' : value;
}
/** 上次停留的页 → { value, reason }；没有记录就用默认，记录失效则回退 + 原因。 */
function restoreParsePage(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') return { value: 'butler', reason: '' };
  if (RESTORE_PAGES.indexOf(value) !== -1) return { value: value, reason: '' };
  return { value: 'butler', reason: '上次停留的页面「' + restoreClip(value, 24) + '」已不存在 → 已回退「大管家」' };
}
function restoreParseTab(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') return { value: 'dialogue', reason: '' };
  if (RESTORE_TABS.indexOf(value) !== -1) return { value: value, reason: '' };
  return { value: 'dialogue', reason: '上次的页签「' + restoreClip(value, 24) + '」已不存在 → 已回退「对话」' };
}
function restoreParseStatusBar(raw) {
  if (raw === '1') return { value: true, reason: '' };
  if (raw === '0') return { value: false, reason: '' };
  if (raw === null || raw === undefined || raw === '') return { value: false, reason: '' };
  return { value: false, reason: '状态条展开态记录无效（' + restoreClip(raw, 24) + '）→ 已回退收起' };
}
/** 游标表 { sessionId: 最大事件 seq }：坏值整条丢弃，不猜（宁可不显示未读）。 */
function restoreParseCursors(raw) {
  const out = {};
  if (!raw) return out;
  let parsed;
  try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { return out; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  Object.keys(parsed).forEach(function (sessionId) {
    const value = parsed[sessionId];
    if (sessionId !== '' && typeof value === 'number' && Number.isFinite(value) && value > 0) {
      out[sessionId] = Math.floor(value);
    }
  });
  return out;
}
/** 每个会话各自的滚动位置 { sessionId: scrollTop }。 */
function restoreParseScroll(raw) {
  const out = {};
  if (!raw) return out;
  let parsed;
  try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { return out; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  Object.keys(parsed).forEach(function (sessionId) {
    const value = parsed[sessionId];
    if (sessionId !== '' && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      out[sessionId] = Math.floor(value);
    }
  });
  return out;
}
/**
 * 会话恢复：记录里的 sessionId 必须仍在会话清单里才恢复。
 * knownIds 不是数组（清单不可用 / 还没加载）→ 先按记录尝试，pending=true，等清单回来再校验。
 */
function restoreResolveSession(rawId, knownIds) {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (id === '') return { value: '', reason: '', pending: false };
  if (!Array.isArray(knownIds)) return { value: id, reason: '', pending: true };
  if (knownIds.indexOf(id) !== -1) return { value: id, reason: '', pending: false };
  return { value: '', reason: '上次查看的会话已不在会话清单里（' + restoreClip(id, 36) + '）→ 已回退自动绑定', pending: false };
}
/**
 * 未读：对话窗口里 seq 大于「上次看到的游标」的消息条数。
 * 游标未知 / 消息结构不符 → known=false，页面不显示任何假数字。
 * 窗口整个都是新的（count >= windowSize）→ capped=true，徽标显示「N+」。
 */
function restoreUnread(messages, cursor, windowSize) {
  if (!Array.isArray(messages) || !Number.isFinite(cursor) || cursor <= 0) {
    return { count: 0, capped: false, known: false };
  }
  const seqs = [];
  messages.forEach(function (message) {
    if (message && typeof message === 'object' && Number.isFinite(message.seq)) seqs.push(message.seq);
  });
  if (seqs.length === 0) return { count: 0, capped: false, known: true };
  const count = seqs.filter(function (seq) { return seq > cursor; }).length;
  const limit = Number.isFinite(windowSize) && windowSize > 0 ? windowSize : seqs.length;
  return { count: count, capped: count > 0 && count >= limit, known: true };
}
/** 未读徽标文案：不显示 0，也不显示猜出来的值。 */
function restoreUnreadBadge(view) {
  if (!view || view.known !== true || !Number.isFinite(view.count) || view.count <= 0) {
    return { text: '', hidden: true, count: 0 };
  }
  return { text: view.capped ? view.count + '+' : String(view.count), hidden: false, count: view.count };
}
/** 对话响应 → 新的「已看到」游标（data.cursor 与窗口内最大 message.seq 取大者）。 */
function restoreNextCursor(data) {
  if (!data || typeof data !== 'object') return null;
  let cursor = Number.isFinite(data.cursor) && data.cursor > 0 ? data.cursor : null;
  const messages = Array.isArray(data.messages) ? data.messages : [];
  messages.forEach(function (message) {
    if (message && Number.isFinite(message.seq) && (cursor === null || message.seq > cursor)) cursor = message.seq;
  });
  return cursor;
}
/** 毫秒时长 → 人话（不到 1 分钟 / N 分钟 / N 小时 M 分 / N 天 M 小时）。 */
function restoreUptime(ms, firstBoundAt, now) {
  let value = Number(ms);
  if (!Number.isFinite(value) || value < 0) {
    const start = typeof firstBoundAt === 'string' ? Date.parse(firstBoundAt) : NaN;
    const stamp = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    value = Number.isFinite(start) ? stamp - start : NaN;
  }
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 60000) return '不到 1 分钟';
  const minutes = Math.floor(value / 60000);
  if (minutes < 60) return minutes + ' 分钟';
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return hours + ' 小时' + (restMinutes > 0 ? ' ' + restMinutes + ' 分' : '');
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return days + ' 天' + (restHours > 0 ? ' ' + restHours + ' 小时' : '');
}
/** api/butler/continuity → 绑定条上的「常驻 X · 重建 N 次」；不可用显示「未知」。 */
function continuityView(payload, now) {
  const unavailable = function (reason) {
    const suffix = reason ? '：' + restoreClip(reason, 80) : '';
    return {
      ok: false, uptimeText: '常驻 未知', rebuildText: '重建 未知', sessionId: '', titleText: '',
      title: 'api/butler/continuity 不可用' + suffix + '（常驻时长 / 重建次数未知）'
    };
  };
  if (!payload || typeof payload !== 'object' || payload.ok === false || payload.available !== true) {
    return unavailable(payload && typeof payload.reason === 'string' ? payload.reason : '');
  }
  const uptime = restoreUptime(payload.uptimeMs, payload.firstBoundAt, now);
  const rebuild = Number(payload.rebuildCount);
  return {
    ok: true,
    sessionId: typeof payload.sessionId === 'string' ? payload.sessionId : '',
    titleText: typeof payload.title === 'string' ? payload.title : '',
    uptimeText: uptime === '' ? '常驻 未知' : '常驻 ' + uptime,
    rebuildText: Number.isFinite(rebuild) && rebuild >= 0 ? '重建 ' + Math.floor(rebuild) + ' 次' : '重建 未知',
    title: 'api/butler/continuity' + (typeof payload.source === 'string' && payload.source !== '' ? ' · ' + payload.source : '')
  };
}
/**
 * api/butler/context → 上下文 pill。
 * 口径：用 used/limit 算百分比（percent 字段只做参考）；>80% 警示；
 * 100%（预算已满）或不可用 → 降级文案「未知」，不显示一个会被当成可用的假数字。
 */
function contextPillView(payload) {
  const unknown = function (title, tone) {
    return { ok: false, text: '上下文 未知', tone: tone || 'muted', percent: null, title: title };
  };
  if (!payload || typeof payload !== 'object' || payload.ok !== true) {
    const reason = payload && typeof payload.reason === 'string' ? '：' + restoreClip(payload.reason, 80) : '';
    return unknown('api/butler/context 不可用' + reason + '（上下文预算未知）');
  }
  const used = Number(payload.used);
  const limit = Number(payload.limit);
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0 || used < 0) {
    return unknown('api/butler/context 字段无效（used/limit 不是有效数字）→ 上下文预算未知');
  }
  const percent = Math.max(0, Math.round((used / limit) * 100));
  if (percent >= 100) {
    return {
      ok: true, text: '上下文 未知', tone: 'warn', percent: percent,
      title: '上下文预算已满（' + used + '/' + limit + '，' + percent + '%）：按降级口径显示未知，等压缩后恢复'
    };
  }
  return {
    ok: true,
    text: '上下文 ' + percent + '%',
    tone: percent > 80 ? 'warn' : '',
    percent: percent,
    title: '上下文预算 ' + used + '/' + limit + '（' + percent + '%）' + (percent > 80 ? ' · 已超过 80%，注意压缩' : '')
  };
}
const DIGEST_KIND_LABEL = {
  done: '完成', 'task.done': '完成',
  dispatched: '派发', dispatch: '派发', 'task.dispatched': '派发',
  alert: '告警', alerts: '告警', 'alert.raised': '告警',
  event: '事件', 'board-event': '事件',
  blocked: '受阻'
};
/**
 * digest item.kind → 中文文案。宿主给的是板事件 kind（如 task.done / task.dispatched）、
 * 'dispatch'（层级）或 'alert'（告警）；认不出时保留原值截断，不硬造分类。
 */
function digestKindLabel(kind) {
  const key = String(kind === null || kind === undefined ? '' : kind).trim().toLowerCase();
  if (key === '') return '事件';
  if (DIGEST_KIND_LABEL[key]) return DIGEST_KIND_LABEL[key];
  if (key.endsWith('.done')) return '完成';
  if (key.endsWith('.dispatched') || key.endsWith('.dispatch')) return '派发';
  if (key.endsWith('.alert') || key.endsWith('.alerts')) return '告警';
  return restoreClip(key, 12);
}
/**
 * api/butler/digest?days=N → 只读浮层口径（counts + 前几条 items；空 = 暂无归档）。
 * 宿主契约：counts 某项数据源不可用 = null（页面显示「—」），**不是 0**；闭口不估算。
 */
function digestView(payload) {
  if (!payload || typeof payload !== 'object' || payload.ok !== true) {
    return { ok: false, empty: true, reason: '', date: '', source: '', coverage: '', degraded: [], counts: null, countsText: '', items: [] };
  }
  const rawCounts = payload.counts && typeof payload.counts === 'object' ? payload.counts : {};
  const countOf = function (key) {
    const value = Number(rawCounts[key]);
    return rawCounts[key] !== null && rawCounts[key] !== undefined && Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : null;
  };
  const counts = { done: countOf('done'), dispatched: countOf('dispatched'), alerts: countOf('alerts') };
  const shownCount = function (value) { return value === null ? '—' : String(value); };
  const degraded = payload.degraded && Array.isArray(payload.degraded.reasons)
    ? payload.degraded.reasons.filter(function (reason) { return typeof reason === 'string' && reason !== ''; }).slice(0, 3)
    : [];
  const items = (Array.isArray(payload.items) ? payload.items : [])
    .filter(function (item) { return item && typeof item === 'object' && typeof item.text === 'string'; })
    .slice(0, 6)
    .map(function (item) {
      return {
        kind: digestKindLabel(item.kind),
        text: restoreClip(item.text, 160),
        at: typeof item.at === 'string' ? item.at : (Number.isFinite(item.at) ? new Date(item.at).toISOString() : '')
      };
    });
  return {
    ok: true,
    empty: items.length === 0,
    reason: '',
    date: typeof payload.date === 'string' ? payload.date : '',
    source: typeof payload.source === 'string' ? payload.source : '',
    coverage: typeof payload.coverage === 'string' ? payload.coverage : '',
    degraded: degraded,
    counts: counts,
    countsText: '完成 ' + shownCount(counts.done) + ' · 派发 ' + shownCount(counts.dispatched) + ' · 告警 ' + shownCount(counts.alerts),
    items: items
  };
}
/** 纯函数入口：初始化时挂到 window，测试与新 DOM（官方会话视图）都复用同一套口径。 */
const RESTORE_PURE = {
  PREFIX: RESTORE_PREFIX,
  KEYS: RESTORE_KEYS,
  PAGES: RESTORE_PAGES,
  TABS: RESTORE_TABS,
  parsePage: restoreParsePage,
  parseTab: restoreParseTab,
  parseStatusBar: restoreParseStatusBar,
  parseCursors: restoreParseCursors,
  parseScroll: restoreParseScroll,
  resolveSession: restoreResolveSession,
  unread: restoreUnread,
  unreadBadge: restoreUnreadBadge,
  nextCursor: restoreNextCursor,
  uptime: restoreUptime,
  continuityView: continuityView,
  contextPillView: contextPillView,
  digestView: digestView,
  digestKindLabel: digestKindLabel,
};
if (typeof window !== 'undefined') window.__dshhpState = RESTORE_PURE;
/* __DSHHP_STATE_END__ */
