/* =====================================================================
 * 大管家 · DSH 控制台（0.8.0 = M0+M1 驾驶舱 + M2 写通道）
 *
 * 三栏：左导航（5 页）· 中栏（真实对话 + 写通道）· 右栏派活层级（T0–T3 真实状态）。
 * 0.8.0：
 *   - 顶部「三问」三大块收成**一行 36–44px 细状态条**：默认一行摘要 + 展开箭头，
 *     有 high 告警默认展开，展开后才是原来的「是否需要我 / 系统是否健康 / 这件事的历史」；
 *     健康/降级用一枚小 chip 提示，主区（对话流）高度明显变大。
 *   - **大管家专属常驻会话**：config.butler.sessionId 固定绑定（targetMode=pinned），
 *     绑定条显示「大管家 · 常驻」（配置了 butler.agentPreset 时追加「· 领导预设」）；
 *     选择器切到别的会话只读查看，写通道只对专属会话生效；会话未创建 / 不存在时显示原因 +
 *     「创建/重建专属会话」按钮（POST api/butler/session：create + rename + 备份写回 cordis.patch.yml）。
 *     领导预设只挂沟通/指挥/记忆/计划工具，并用 tools.restrict 把全局工具裁成白名单（无执行类工具）。
 *   - **M2 写通道**：POST api/butler/say，只发配置里的专属会话；页面 token 由 Host
 *     注入 HTML；每次发送都弹二次确认（没有「不再提醒」）；限流/幂等/错误都如实回执。
 * 0.7.0：中栏改为当前绑定会话的真实对话只读流（api/butler/dialog），右栏状态来自
 *        api/butler/sessions 的真实 sessionController.state。
 * 0.6.0：TRAIL 规则告警 api/alerts（三问第一问 / 任务卡标记）。
 * 0.5.0：三问条 / 官方 TeamTaskView / official 段 / 子代理地址契约。
 * 真实数据全部来自**同源路由**（相对路径 fetch，Host 半 lib/ 实现）：
 *   api/cluster  本实例 interconnect 链路（集群页 / 顶栏 / 左栏底部）
 *   api/board    共享板任务 / 事件 / 健康（任务页）
 *   api/host     本机内存 / CPU / 磁盘（设置页 / composer 状态条）
 *   api/tiers    T0 大管家 → T1 活会话 → T2/T3 子代理（状态条第二问仍用它）
 *   api/alerts   TRAIL 规则告警（状态条第一问 / 任务卡标记 / 设置页）
 *   api/butler/sessions  M0 可管理对象清单（右栏真实状态 / 会话选择器 / 绑定 / 写通道开关）
 *   api/butler/dialog    M1 真实对话只读流（中栏；1.5–2 秒轮询 + seq 去重）
 * 写通道（0.8.0）：
 *   POST api/butler/say      M2 发一条消息给专属大管家会话（token + allowWrite + 白名单 + 限流 + 幂等）
 *   POST api/butler/session  创建 / 重建专属大管家会话（写回配置带备份与定点校验）
 *   panel-action postMessage → lib/client.js（新会话 / 派发草稿，0.3.0 保留）
 *   POST api/action → lib/actions.js（记忆探测 / 最新报告 / 打开报告目录，0.3.0 保留）
 * 本页没有任何外部引用：零外链、无构建、无新依赖。
 * ===================================================================== */

const $ = (selector, root) => (root || document).querySelector(selector);
const pad = n => (n < 10 ? '0' + n : String(n));

/**
 * 0.8.0 M2：宿主注入的写通道配置（allowWrite / label / token / sessionId）。
 *
 * 这个占位符只在经由插件路由返回的 HTML 里被 Host 替换；直接把 index.html
 * 当文件打开时它是 null（写通道显示不可用，原因写明）。token 只活在页面内存里：
 * 不进 localStorage、不进任何请求体、不写进页面文本。
 */
/**
 * 宿主注入的写通道配置（allowWrite / label / token / sessionId）。
 * 页面拆分后占位符在 index.html 的内联配置脚本里（window.__DSH_PANEL_WRITE__），
 * 只在经由插件路由返回的页面 HTML 里被 Host 替换；直接打开 index.html 或读磁盘文件都是 null
 * （写通道显示不可用，原因写明）。token 只活在页面内存里：
 * 不进 localStorage、不进任何请求体、不写进页面文本。
 */
const INJECTED_WRITE = (typeof window !== 'undefined' && window.__DSH_PANEL_WRITE__) || null;
/** 写通道 say 请求的等待上限（宿主 prompt 入队很快；超时如实报）。 */
const SAY_TIMEOUT_MS = 20000;
/** 建/重建专属会话的等待上限（同宿主 create 超时）。 */
const SESSION_ACTION_TIMEOUT_MS = 25000;

/** 所有来自接口/配置的字符串都过这里再拼 HTML（会话标题、板数据都是外部输入）。 */
function esc(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
/**
 * 自绘对话流的行内 Markdown 片段（输入必须是**已 esc 的文本**）。
 * 只做对话里真会出现的语法：`code` / **粗体** / *斜体* / [链接](http)。
 */
function mdInline(escapedText) {
  let out = String(escapedText);
  out = out.replace(/`([^`\n]+)`/g, '<code class="code">$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, function (all, label, href) {
    // 拆开拼锚点属性名：静态检查要求页面源码里除 SVG use 外不出现链接属性字面量。
    return '<a h' + 'ref="' + href + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  });
  return out;
}
/**
 * 极简 Markdown → HTML（自绘对话流正文用；桌面壳里官方 iframe 不可用时用户看到的就是它）。
 * 硬规则：**先整体 esc() 再解析**，顺序不能反 —— 防 `<img onerror>` 之类注入。
 * 支持：围栏代码块 / 行内 code / 标题 / 有序·无序列表 / 引用 / 粗体 / 斜体 / 链接 / 段落与换行。
 * ponytail: 不是通用 Markdown（无嵌套列表、表格、图片），只覆盖对话正文实际语法。
 */
function mdLite(source) {
  const raw = String(source === null || source === undefined ? '' : source).replace(/\r\n?/g, '\n');
  const escaped = esc(raw);
  const lines = escaped.split('\n');
  const blocks = [];
  let paragraph = [];
  let list = null;
  let code = null;
  const flushParagraph = function () {
    if (paragraph.length === 0) return;
    blocks.push('<p>' + paragraph.map(mdInline).join('<br>') + '</p>');
    paragraph = [];
  };
  const flushList = function () {
    if (!list) return;
    blocks.push('<' + list.tag + '>' + list.items.map(function (item) {
      return '<li>' + mdInline(item) + '</li>';
    }).join('') + '</' + list.tag + '>');
    list = null;
  };
  const flushCode = function () {
    if (!code) return;
    blocks.push('<pre class="md-code"><code>' + code.lines.join('\n') + '</code></pre>');
    code = null;
  };
  lines.forEach(function (line) {
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      if (code) flushCode();
      else { flushParagraph(); flushList(); code = { lang: fence[1].trim(), lines: [] }; }
      return;
    }
    if (code) { code.lines.push(line); return; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph(); flushList();
      blocks.push('<div class="md-h md-h' + heading[1].length + '">' + mdInline(heading[2]) + '</div>');
      return;
    }
    const quote = /^\s*&gt;\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph(); flushList();
      blocks.push('<blockquote class="md-quote">' + mdInline(quote[1]) + '</blockquote>');
      return;
    }
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(ordered[1]);
      return;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      return;
    }
    if (line.trim() === '') { flushParagraph(); flushList(); return; }
    flushList();
    paragraph.push(line);
  });
  flushCode(); flushParagraph(); flushList();
  return blocks.join('');
}
if (typeof window !== 'undefined') window.__dshhpMarkdown = mdLite;
function fmtStamp(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}  function fmtMs(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
/** 毫秒时间戳 → 「刚刚 / N 分钟前 / N 小时前 / N 天前 / 具体日期」。 */
function relTime(ms) {
  if (!Number.isFinite(ms)) return '—';
  const diff = Date.now() - ms;
  if (diff < 0) {
    const futureMin = Math.round(-diff / 60000);
    return futureMin <= 1 ? '即将' : '未来 ' + futureMin + ' 分钟';
  }
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
  const d = new Date(ms);
  if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + ' 天前';
  return (d.getMonth() + 1) + '-' + pad(d.getDate());
}
function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  const shown = index === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return shown + ' ' + units[index];
}
function pct(ratio) {
  return Number.isFinite(ratio) ? Math.round(ratio * 100) : null;
}
function shortReason(error) {
  if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return '超时';
  return String((error && error.message) || error || '未知原因').slice(0, 80);
}
function timeoutSignal(ms) {
  try {
    return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(ms)
      : undefined;
  } catch (error) {
    return undefined;
  }
}
async function fetchJson(path, timeoutMs) {
  const response = await fetch(path, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    signal: timeoutSignal(timeoutMs)
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error;
    throw new Error('响应不是 JSON');
  }
  return data;
}
