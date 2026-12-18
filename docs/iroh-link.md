# iroh-link 承载层与 frp（SakuraFrp）接入

`lib/iroh-link/` 是 `dsh-html-panel` 自带的设备链路承载层（1.0.0 从 `dsh-team-mesh` 迁入）。
它只做一件事：**占住稳定本地端口（`LocalFront`），把对端 DSH webserver 通过 iroh / ssh / frp
接到这个端口上**；`dsh-interconnect` 与面板照旧拨 `http://127.0.0.1:<localPort>`。
本版（工作区 1.4.0）在承载层上补齐了 **frp（SakuraFrp 类）承载**：设置页可直接填公网目标、
对端有 `frpc-host.ps1` 守护脚本、支持 `tcp` / `http` / `https` 三种前端转发语义。

> 历史隧道测试只验证到临时 101 服务。真实 DSH 接入必须独立验证；文中的域名、证书和端口均为占位示例。

## 1. 前端口与探活语义

- 每个 peer 的 `localPort` 由 `LocalFront` 在整个服务生命周期里**只 bind 一次**（躲开 Windows
  TIME_WAIT 的 10048）。切换后端 = `setTarget(...)`，不重绑前端口。
- 探活统一是 `GET /interconnect/link` 的 WebSocket Upgrade（带 `Authorization: Bearer <DSH_INTERCONNECT_TOKEN>`）：
  - 返回 **101** = `up`（承载通且 token 被接受）；
  - 普通响应 **401 / 403** = `degraded`（入口、宿主或互联插件拒绝升级，**不重启**隧道）；
  - 连接失败 / 超时 = `down`，按退避重启 / 回退。
- `LocalFront.setTarget` 接受：
  - 数字：本机 `127.0.0.1:<port>`（iroh/ssh 隧道后端）；
  - `{ host, port, mode }`：frp 公网目标（`mode` 缺省 `tcp`）。

## 2. 配置（`cordis.patch.yml` 的 `config.irohLink`）

```yaml
irohLink:
  enabled: true
  transport: frp          # iroh | ssh | frp（全局默认，可被 peer 覆盖）
  fallbackTransport: ssh  # 主承载连续失败后切过去
  credFile: ...           # DSH_INTERCONNECT_TOKEN 所在 credentials.yaml
  peers:
    <peerName>:
      localPort: 13086
      transport: frp
      fallbackTransport: frp
      frp:
        remoteHost: xxx.sakurafrp.cc   # 只填域名/IPv4（不含协议/端口/路径）
        remotePort: 12345              # 1-65535
        mode: tcp                      # tcp | http | https（缺省 tcp）
        caFile: C:\certs\relay.example.test.crt  # 可选，仅 https：额外信任的 CA / 自签证书 PEM（如 SakuraFrp 自动 HTTPS 的 <host>.crt）
```

- `normalizeIrohLinkConfig` 对非法值不抛错：`mode` 去空格转小写，未知值回落 `tcp`；非法
  `remoteHost` → `''`、非法 `remotePort` → `0`（由 `FrpTransport.start()` 报可读错）；
  `caFile` 去空格、为空时不出现在归一化结果里（保持既有目标形状）。
- **严格校验不变**：`caFile` 只是把指定 PEM 加入信任锚（Node `ca` 选项），`rejectUnauthorized`
  仍是 `true`、主机名校验仍按 `remoteHost`/SNI 做——不是 insecure，也不暴露跳过校验的运行时配置项。
  不填 `caFile` 时只用系统根证书。
- `FrpTransport.start()` **不做网络 IO**，只校验配置并置 active；可达性交给探活。
- 路线偏好（`route-prefs.json`）只影响选路顺序，**不会丢失配置候选**。

## 3. 设置页改 frp 目标（不手改 `cordis.patch.yml`）

设置页新增「**frp 公网目标（SakuraFrp）**」卡片：

- 读 `GET api/butler/frp`（只读，无需 token），显示每个已配置 peer 的
  `configured`（`cordis.patch.yml` 的 `peer.frp`）/ `override`（设置页覆盖）/
  `effective`（最终生效）与来源（`override` > `config` > `none`）。
- 每行可填公网地址、端口、模式（`tcp` / `http（改写 Host）` / `https（TLS + 改写 Host）`），
  「保存」→ `POST api/butler/frp`，带页面注入的 `x-butler-write-token`（不用 `butler.allowWrite`，
  这是网络设置）；「清除」→ 发 `null` 删除覆盖，回落到配置文件。
- 保存写入 **`$DSH_HOME/dsh-html-panel/frp-targets.json`**（原子写：同目录 tmp + rename）：

```json
{
  "schemaVersion": 1,
  "targets": {
    "server": { "remoteHost": "xxx.sakurafrp.cc", "remotePort": 12345, "mode": "http" }
  }
}
```

- 读失败（缺失 / 损坏 / 不可读）一律回落「无覆盖」并如实报告 `targetsSource.source`，
  不删原文件、不断链路；写请求先校验（未知设备 / 未知字段 / 非法 host / port / mode → 4xx
  `{ok:false, code, reason}`）再落盘。
- 保存成功后，承载层 `applyFrpTargets(touched)` 会重取覆盖，并**只对目标变化且有前端口的 peer
  异步重连**；响应里 `apply: "async"`，页面提示「异步重连，刷新确认生效目标」，不假装即时生效。
- **覆盖按字段合并**：设置页只写 `remoteHost` / `remotePort` / `mode`，`cordis.patch.yml` 的
  `peer.frp.caFile` 在覆盖生效时仍保留（`effective = { ...configured, ...override }`），不会因为
  在设置页点了一次保存就把配置里的 CA 证书弄丢。`POST` 请求体也接受可选 `caFile` 字段
  （仅 `mode: "https"`；非字符串 / 超 1024 字符 / 配非 https 模式 → `400 bad-ca-file`）。
- token 只在请求头；响应 JSON、日志、错误里都不出现 token。
- 覆盖文件每次激活前重取（`readFrpTargets` 注入 `IrohLinkService`），DSH 重启后仍生效。

### API 形状

- `GET|HEAD api/butler/frp` → `200`：

```json
{
  "generatedAt": "...",
  "ok": true,
  "targets": { "server": { "remoteHost": "...", "remotePort": 12345, "mode": "http" } },
  "targetsSource": { "source": "file|missing|corrupt|unreadable", "fallback": false, "reason": "..." },
  "peers": [
    { "name": "server", "configured": {...}|null, "override": {...}|null, "effective": {...}|null, "source": "override|config|none" }
  ]
}
```

- `POST api/butler/frp` 请求体：`{ "devices": { "<已知 peerName>": { remoteHost, remotePort, mode, caFile? } | null } }`
  （null 或空 host+空 port 且无 caFile = 清除覆盖；只给 caFile 而 host 为空 → `400 bad-host`）。成功返回
  `{ ok:true, targets, changed, touched, apply:"async"|"none" }`；
  鉴权失败 `401 write-token-missing|write-token-invalid`，无设备 `503 no-devices`，校验失败 `400`。

## 4. `tcp` / `http` / `https` 三种模式

| mode | LocalFront 行为 | 对端 frpc 隧道要求 |
| --- | --- | --- |
| `tcp`（默认） | 前端口原始字节流转发到 `remoteHost:remotePort`（原 TCP pipe） | `type = tcp`，`remote_port` 公网端口；**隧道关了「自动 HTTPS」**（公网口说明文） |
| `http` | 交给内嵌 `http.Server`：普通请求用 `http.request` 转发；Upgrade（WebSocket，如 `/interconnect/link`）按原始头重写后字节流转发。两者都把 `Host` 改写成公网目标（非标准端口带上 `:port`） | `type = http`，`custom_domains` 对应 `remoteHost`（公网入口通常 80） |
| `https` | 同 `http`，但到对端入口走 TLS：`SNI = remoteHost`，证书严格校验（系统根证书 + 可选 `caFile`） | `type = https`，或 **`type = tcp` + SakuraFrp「自动 HTTPS」**（frpc 在公网口终止 TLS 再用明文回源本地） |

- 上游不可达时，普通请求返回 `502 frp 上游不可达（<错误 code>）`（如 `DEPTH_ZERO_SELF_SIGNED_CERT`
  会出现在日志与响应体里）；Upgrade 返回 `HTTP/1.1 502 Bad Gateway`。`caFile` 读不到时返回
  `502 frp 上游证书配置错误：CA 文件读取失败…`，`FrpTransport.start()` 也会先报可读错、不启动。
- HTTPS 始终验证证书和主机名，自签证书请指定可信的 `caFile`。普通请求和 WebSocket Upgrade 共用同一套 TLS 选项。
- 若对端自动终止 TLS 并明文回源，请选 `https`，用证书覆盖的入口域名作为目标。

## 5. 对端守护脚本

两个 PowerShell 脚本都在 `lib/iroh-link/`，**纯 ASCII**（Windows PowerShell 5.1 对无 BOM `.ps1`
按 ANSI 解析），随插件发布。

### 5.1 `iroh-host.ps1`（iroh 对端）

见脚本头部注释：探测 DSH webserver 端口 101 → 重启 `dumbpipe listen-tcp --host 127.0.0.1:<port>`
→ 把完整 ticket 写入 `ticket.txt`。`run-host.cmd` 是计划任务包装。

### 5.2 `frpc-host.ps1`（frp 对端，新增）

循环（默认每 10 秒）：

1. 用 `credentials.yaml` 的 token 探本机 DSH 进程监听端口，`101` 的那个就是真实
   webserver 端口（每次 DSH 重启会变）；
2. 把 frpc 配置里 `[dsh]`（INI）或 `name = "dsh"` 的 `[[proxies]]`（TOML）的 `local_ip` /
   `local_port` 改成 `127.0.0.1:<port>`；段不存在则按 `-ProxyType` / `-RemotePort` /
   `-CustomDomain` 追加；配置变化时原子写（tmp + rename，UTF-8 无 BOM）；
3. 端口 / 配置变化或 frpc 退出时重启 `frpc.exe -c <root>\frpc.ini|frpc.toml`；
4. 写 `<root>\state.json`（`ok` / `dshPort` / `frpcPid` / `running` / `config` / `error` 等，不含 token）。

关键参数：

| 参数 | 说明 |
| --- | --- |
| `-Root` | 状态/日志/frpc 所在目录，缺省 `%USERPROFILE%\.dsh\frp-host` |
| `-CredFile` | `credentials.yaml` 路径，缺省 `%USERPROFILE%\.dsh\.credentials.yaml` |
| `-Frpc` | `frpc.exe` 路径，缺省 `<Root>\frpc.exe` |
| `-Template` | 你的 SakuraFrp frpc 配置模板路径（`.ini` 或 `.toml`）；缺省依次找 `<Root>\frpc.template.ini` / `.toml` |
| `-Section` | 隧道段名，缺省 `dsh` |
| `-Format` | `auto`（按模板扩展名）/ `ini` / `toml` |
| `-ServerAddr` / `-ServerPort` / `-AuthToken` | 无模板时生成最小配置用（也可用环境变量 `SAKURA_SERVER_ADDR` / `SAKURA_SERVER_PORT` / `SAKURA_TOKEN`） |
| `-ProxyType` / `-RemotePort` / `-CustomDomain` | 追加/匹配隧道段用：`tcp`+`remote_port`，或 `http`/`https`+`custom_domains`（也可用 `SAKURA_CUSTOM_DOMAIN`） |
| `-LocalPort` | >0 时跳过 DSH 端口探测（离线渲染配置 / 自检用） |
| `-ConfigOnly` | 只生成/更新配置并写 state，不启动 frpc、不要求 frpc.exe 存在 |
| `-Once` | 只跑一轮（排障用） |

SakuraFrp 配置字段以你从 SakuraFrp 启动器导出/生成的模板为准：**推荐直接把 SakuraFrp 启动器
生成的实际配置文件复制成 `<Root>\frpc.template.ini` 或 `.toml`**，脚本只改其中 `dsh` 段的
本地端口，服务端地址、访问密钥和隧道字段保持原样，不靠猜测。无模板时的最小生成配置：

```ini
[common]
server_addr = <ServerAddr>
server_port = <ServerPort>
token = <AuthToken>

[dsh]
type = tcp
local_ip = 127.0.0.1
local_port = <探测到的 DSH 端口>
remote_port = <RemotePort>
```

（TOML 则为 `serverAddr` / `serverPort` / `auth.token` + `[[proxies]]` 的 `name/type/localIP/
localPort`；`http`/`https` 用 `customDomains = ["<CustomDomain>"]`。不同版本 SakuraFrp 的 frpc
鉴权字段可能是 `token` 或 `user`，所以模板优先。）

计划任务（示例，与 `run-host.cmd` 同一套做法；`run-frpc.cmd` 是包装）：

```powershell
$root = "$env:USERPROFILE\.dsh\frp-host"
$plugin = "<插件目录>"      # 例：...\node_modules\dsh-html-panel
# 把 frpc.exe 放到 $root，备好 $root\frpc.template.ini（或 .toml）
powershell -NoProfile -ExecutionPolicy Bypass -File "$plugin\lib\iroh-link\frpc-host.ps1" -Root $root -ConfigOnly
# 上一步先离线渲染一次，确认 $root\frpc.ini 正确（可再交给 frpc verify -c <file>）
schtasks /Create /TN "dsh-frp-host" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "cmd /c `"`"$plugin\lib\iroh-link\run-frpc.cmd`"`""
```

注意：

- 对端 frpc 的隧道类型要与面板 `peer.frp.mode` 匹配（§4）：`tcp` ↔ `type=tcp`；
  `http`/`https` ↔ `type=http/https` + `custom_domains`。
- frpc 的 `remote_port` 或域名是**公网入口**；面板设置页填的是同一个公网目标的
  `remoteHost`/`remotePort`（HTTP 通常 80、HTTPS 通常 443，TCP 为 `remote_port`）。

## 6. 验证与边界

在仓库根目录运行：

```sh
node tools/frp-selfcheck.mjs --demo
node --test tools/iroh-link.test.mjs tools/frp-targets.test.mjs tools/route-prefs.test.mjs
node --test tools/iroh-link.integration.test.mjs
npm run check:ui
```

- 本机回环测试使用临时服务，覆盖 TCP、HTTP vhost、HTTPS 与 WebSocket 升级。iroh 真管道测试还依赖可用的 dumbpipe 及其连接条件。
- 上线验收要确认目标宿主启用互联插件，并核对回源端口。桌面端口可能随重启变化；不要把测试端口当作固定端口。
- 本地示例通过不等于真实隧道、远端鉴权或自动恢复已通过。401/403 请按宿主鉴权规则检查配置，502 请核对回源、协议和证书；不要关闭 TLS 校验。
- 目标地址、隧道配置和凭据留在本机，不要粘贴进命令行、日志或版本库。
