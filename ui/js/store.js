/* =====================================================================
 * MOCK —— 只在**首次加载失败**时使用的兜底数据。
 * 用兜底数据渲染的模块会在徽标/提示里明确标「mock 兜底 · 原因」，绝不冒充真实数据。
 * ===================================================================== */
const MOCK = {
  /* 6 个常用动作：前 5 个可点；重启 DSH 永久禁用（红线）。 */
  actions: [
    { id: 'new-session', label: '新会话', desc: 'DSH 新会话入口（与 Ctrl+Alt+N 同一 API）', ico: '＋' },
    { id: 'dispatch', label: '派发', desc: '面板不能直接调 mesh_* 工具，会给出草稿替代方式', ico: '⇢' },
    { id: 'board', label: '看板', desc: '等待共享板数据…', ico: '▤' },
    { id: 'notes', label: '记忆', desc: '探测并打开 OpenViking Studio', ico: '⌕' },
    { id: 'latest-report', label: '报告', desc: '读取 docs 目录最新 .md', ico: '▦' }
  ],
  disabledAction: { label: '重启 DSH', desc: '红线：不由面板重启 DSH', ico: '⟳',
    reason: '红线：面板不提供重启、结束或接管 DSH 进程的能力，按钮永久禁用。' },
  /* 兜底任务：字段形状与 api/board 的 tasks 一致，只是内容是示例。 */
  tasks: [
    { id: 'mock-task-1', title: '示例任务：核对板服务监听地址', state: 'leased', owner: 'example-owner',
      node: 'example-node', evidenceCount: 2, acceptance: ['示例验收标准：三处取证', '示例验收标准：可复核'],
      brief: 'mock 兜底数据，不是真实任务。', lifecycle: 'working', ackState: 'acked', updatedAt: Date.now() - 120000 },
    { id: 'mock-task-2', title: '示例任务：汇总升级清单', state: 'done', owner: 'example-owner',
      node: 'example-node', evidenceCount: 3, acceptance: ['示例验收标准：列出变更点'],
      brief: 'mock 兜底数据，不是真实任务。', lifecycle: 'done', ackState: 'acked', updatedAt: Date.now() - 240000 },
    { id: 'mock-task-3', title: '示例任务：双机互发验证', state: 'awaiting', owner: null,
      node: null, evidenceCount: 1, acceptance: ['示例验收标准：互发消息并核对回执'],
      brief: 'mock 兜底数据，不是真实任务。', lifecycle: 'open', ackState: 'pending', updatedAt: Date.now() - 420000 },
    { id: 'mock-task-4', title: '示例任务：清理临时验证目录', state: 'undelivered', owner: null,
      node: null, evidenceCount: 0, acceptance: ['示例验收标准：删前核对绝对路径'],
      brief: 'mock 兜底数据，不是真实任务。', lifecycle: 'open', ackState: 'none', updatedAt: Date.now() - 900000 },
    { id: 'mock-task-5', title: '示例任务：给板服务加观测端点', state: 'stale', owner: 'example-owner',
      node: 'example-node', evidenceCount: 1, acceptance: ['示例验收标准：暴露计数且格式一致'],
      brief: 'mock 兜底数据，不是真实任务。', lifecycle: 'working', ackState: 'acked', updatedAt: Date.now() - 3600000 },
    { id: 'mock-task-6', title: '示例任务：已取消的历史任务', state: 'canceled', owner: null,
      node: null, evidenceCount: 0, acceptance: [], brief: 'mock 兜底数据，不是真实任务。',
      lifecycle: 'canceled', ackState: 'none', updatedAt: Date.now() - 7200000 }
  ],
  /* 兜底事件流：字段形状与 api/board 的 events 一致（at 毫秒，最近在前）。 */
  events: Array.from({ length: 8 }, function (_, index) {
    return {
      task: index < 5 ? 'mock-task-' + (index + 1) : '',
      at: Date.now() - (index + 1) * 90000,
      kind: index % 2 === 0 ? 'task.created' : 'task.reported',
      node: index % 2 === 0 ? 'example-owner' : 'example-worker',
      text: '示例事件正文 ' + (index + 1) + '（mock 兜底数据，不是真实事件）',
      seq: 100 - index
    };
  }),
  /* 兜底本机数据：字段形状与 api/host 一致，只是内容是示例。 */
  host: {
    generatedAt: new Date().toISOString(),
    hostname: 'mock-host（兜底示例）',
    os: { platform: 'mock', release: '0.0.0-mock', uptimeSec: 0 },
    memory: { totalBytes: 34359738368, freeBytes: 13743895347, ratio: 0.6 },
    cpu: { count: 12, load1: 0 },
    disks: [
      { mount: 'C:', label: 'C: 系统盘', totalBytes: 155692564480, freeBytes: 107374182400, ratio: 0.31 },
      { mount: 'D:', label: 'D: 数据盘', totalBytes: 1030792151040, freeBytes: 579820584960, ratio: 0.44 }
    ]
  },
  todosSeed: [
    { text: '核对设备连接状态', done: false },
    { text: '核对板服务监听地址', done: false },
    { text: '通读两个 HTML 版本的 notes', done: true },
    { text: '收尾截图与自检报告', done: false }
  ],
  /* 集群拓扑（mock 兜底）。status 只用 online / offline / unknown 三种。 */
  topology: {
    nodes: [
      { id: 'cloud', label: 'cloud', cx: 500, cy: 60, labelPos: 'above', anchor: 'middle', status: 'online',
        role: '云端工作节点' },
      { id: 'desktop', label: 'desktop', cx: 126, cy: 186, labelPos: 'above', anchor: 'start', status: 'online',
        role: '本机 · 大管家' },
      { id: 'server', label: 'server', cx: 500, cy: 186, labelPos: 'below', anchor: 'middle', status: 'online',
        role: '后台任务服务' },
      { id: 'tablet', label: 'tablet', cx: 874, cy: 186, labelPos: 'above', anchor: 'end', status: 'offline',
        role: '移动设备 · DSH Mobile' }
    ],
    edges: [['cloud', 'desktop'], ['cloud', 'server'], ['cloud', 'tablet'], ['desktop', 'server'], ['server', 'tablet']],
    pending: { cx: 500, cy: 272, r: 16, label: '待接入', role: '未登记的待接入设备' }
  }
};

const STORE_KEY = 'dsh-workbench-todos-b';
/** 四条数据接口的静默刷新间隔。页面隐藏时跳过这一轮。 */
const POLL_MS = 30000;
/** 派活层级的刷新间隔：宿主侧还有 4 秒缓存，这里 15 秒足够且不会打满 interconnect。 */
const TIERS_POLL_MS = 15000;
/** 0.7.0 M0：可管理对象清单/右栏真实状态的刷新间隔（宿主缓存 4 秒）。 */
const BUTLER_POLL_MS = 10000;
/** 0.7.0 M1：真实对话轮询间隔（只读；按 seq 去重合并，页面隐藏时跳过）。 */
const DIALOG_POLL_MS = 2000;
/** 0.7.0 M1：一次读多少条消息事件（官方 maxMessages，上限由宿主再收敛到 50）。 */
const DIALOG_LIMIT = 30;
/* 0.9.0：SSE 实时流（主）；失败/断开退回上面的 2 秒轮询（唯一事实源）。 */
const STREAM_PATH = 'api/butler/dialog/stream';
const STREAM_RETRY_MS = 30000;        // 断线后重连间隔
const STREAM_FAIL_LIMIT = 2;          // 连续两次失败 → 退轮询
const STREAM_POLL_MS = 8000;          // 实时态下的 durable 兜底轮询间隔
const STREAM_TICK_DEBOUNCE_MS = 180;  // durable tick 去抖
const NOTICE_SUMMARY_MAX = 80;
const NOTICE_TEXT_MAX = 20000;        // 展开体截断（与官方 ContextBody 对齐）
/** 板服务的五态 → 页面文案 / 配色类名（其余状态原样显示为「未知 · 原值」）。 */
const TASK_STATES = {
  leased: { text: '租约中', cls: 'leased' },
  awaiting: { text: '等回执', cls: 'awaiting' },
  undelivered: { text: '未送达', cls: 'undelivered' },
  stale: { text: '已过期', cls: 'stale' },
  done: { text: '已完成', cls: 'done' }
};
/** 顶部过期 badge 的模块名。 */
const MODULE_LABEL = { cluster: '链路', board: '共享板', host: '本机', tiers: '层级', alerts: '告警', butler: '会话', dialog: '对话' };
/** 派活层级状态 → 文案（与右栏图例一致；butler 节点自带 statusText 时优先用它）。 */
const TIER_STATUS = { run: '运行中', idle: '空闲', queue: '排队', blocked: '阻塞', done: '已完成' };
/** 0.7.0：会话状态点 → CSS 类（状态点只反映真实 state，不冒充运行中）。 */
const DIALOG_DOT = { run: 'run', queue: 'queue', blocked: 'blocked', idle: 'idle', done: 'done' };
/** 官方 TeamTaskStatus → 中文文案（页面上不直接出现英文状态值）。 */
const TEAM_STATUS = { pending: '待办', in_progress: '进行中', completed: '已完成', deleted: '已取消' };
/**
 * 官方 `TeamBoard.tsx` 的 status→StateDot 映射：
 *   pending→idle / in_progress→ongoing / completed→done（blocked 用 warning，见 teamDot）。
 * `deleted` 官方任务板不渲染（wire view 已过滤），本页对 mesh 的 canceled 任务用 error 点标「已取消」，
 * 方便和"已完成"区分；这是本页自己的补充，不是官方映射。
 */
const TEAM_DOT = { pending: 'idle', in_progress: 'ongoing', completed: 'done', deleted: 'error' };
/** 官方 subagent 目录 `mode` → 中文文案（dsh-client-ui-subagent 契约的地址字段）。 */
const SUBAGENT_MODE = { 'one-shot': '一次性', continuable: '可续聊', unknown: '未知' };
/** 0.6.0：告警严重度 → 中文（页面不直接显示英文 high/medium/low）。 */
const ALERT_SEVERITY = { high: '高', medium: '中', low: '低' };

/** 各模块状态：kind ∈ loading | real | mock | unconfigured；reason 只在 mock 时用。 */
const state = {
  cluster: { kind: 'loading', data: null, reason: '' },
  board: { kind: 'loading', data: null, reason: '' },
  host: { kind: 'loading', data: null, reason: '' },
  tiers: { kind: 'loading', data: null, reason: '' },
  alerts: { kind: 'loading', data: null, reason: '' },
  /* 0.7.0 M0：api/butler/sessions（右栏真实状态 + 会话选择器 + binding） */
  butler: { kind: 'loading', data: null, reason: '' },
  /* 0.7.0 M1：api/butler/dialog（中栏真实对话，按 seq 去重累积） */
  dialog: {
    kind: 'loading', data: null, reason: '', messages: [], cursor: null, hasMore: false, target: '', oldestSeq: null, paging: false,
    /* 0.9.0：SSE live 状态（live 只做展示，永不写进 messages；durable 才是事实源） */
    live: null,
    stream: { kind: 'off', fails: 0, lastPollAt: 0, es: null, retryTimer: null, tickTimer: null, pollTimer: null, endRetry: 0 }
  },
  memory: { kind: 'idle' },
  /* 0.8.0：一行细状态条（默认收起；high 告警自动展开，用户可手动收起） */
  statusBar: { expanded: false, lastHighSig: '' },
  /* 0.8.0 M2：写通道状态（只对配置里的专属会话可用；每次发送二次确认） */
  write: { available: false, reason: '写通道加载中…', sessionId: '', sending: false },
  /* 永续常驻：continuity / context / digest 三条新路由（未加载时一律「未知」，不冒充数据） */
  continuity: { kind: 'loading', data: null, reason: '' },
  context: { kind: 'loading', data: null, reason: '' },
  digest: { kind: 'idle', data: null, reason: '' },
  /* 1.3.0：网络连接路线（GET api/butler/route；POST 只保存偏好，实际路线异步生效）。
   * testing 按设备记「测试」轮询结果；saving 期间禁用全局下拉与行内控件。 */
  route: { kind: 'loading', data: null, reason: '', lastAt: 0, saving: false, testing: {} },
  /* 1.4.0：frp 公网目标覆盖（GET api/butler/frp；POST 只写 frp-targets.json，偏离线覆盖，
   * 承载层异步重连）。saving 记录正在提交的设备名（空串 = 无）。 */
  frp: { kind: 'loading', data: null, reason: '', lastAt: 0, saving: '', rowMsg: {} },
  /* 永续常驻：恢复层运行态（游标 / 滚动位置 / 本次已套用的会话），storage 见 RESTORE_KEYS */
  restore: { cursors: {}, scroll: {}, appliedFor: '' },
  /* 1.2.0：中栏视图模式 —— loading（加载中，仍显示自绘对话流）/ live（官方 iframe 已就绪）
   * / fallback（官方视图不可用，回退自绘对话流并写明原因）。 */
  official: { mode: 'loading', reason: '', sessionId: '', attempt: 0, deadline: 0, budgetMs: 0, bootDeadline: 0, drift: 0, timer: null, watchTimer: null, switching: false, readyAt: 0, alignState: '', injectState: '', diagCount: 0 },
  staleReasons: {},
  staleAt: 0,
  page: 'butler',
  tierSelectedId: ''
};

/* ---------------- 0.9.3：dialog 状态统一重建（修复 0.9.2 换会话红条） ----------------
 * 0.9.2 有三处手写 state.dialog 整体重建，其中会话选择器那处漏了 live/stream，
 * 紧接着 renderDialogHeader() 读 state.dialog.stream.kind 就抛 TypeError，并连锁
 * unhandledrejection（loadDialog）与 2 秒轮询报错。以下统一走 resetDialogState()：
 * 无论谁重建都带 live（默认 null）与 stream（默认保留旧对象或全新默认对象）。 */
function freshDialogStream() {
  return { kind: 'off', fails: 0, lastPollAt: 0, es: null, retryTimer: null, tickTimer: null, pollTimer: null, endRetry: 0, suppressUntil: 0 };
}
/** 取当前 stream 对象；字段被弄丢时当场补一个默认对象（双保险，不让一个字段炸整页）。 */
function dialogStreamOf() {
  if (!state.dialog || typeof state.dialog !== 'object') state.dialog = resetDialogState({});
  if (!state.dialog.stream || typeof state.dialog.stream !== 'object') state.dialog.stream = freshDialogStream();
  return state.dialog.stream;
}
/** 统一重建 state.dialog：默认带 live:null 与 stream（保留上一个对象）；patch.stream=null 表示换全新连接状态。 */
function resetDialogState(patch) {
  const previous = state.dialog && typeof state.dialog === 'object' ? state.dialog : {};
  const next = {
    kind: 'loading', data: null, reason: '', messages: [], cursor: null, hasMore: false,
    target: previous.target || '', boundSessionId: '', oldestSeq: null, paging: false, stickBottom: true,
    live: null,
    stream: previous.stream && typeof previous.stream === 'object' ? previous.stream : freshDialogStream()
  };
  if (patch && typeof patch === 'object') {
    Object.assign(next, patch);
    if (patch.stream === null) next.stream = freshDialogStream();
  }
  return next;
}
