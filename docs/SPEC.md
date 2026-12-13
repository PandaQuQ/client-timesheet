# 给甲方看的工时账本 SPEC

仓库：`PandaQuQ/client-timesheet`（private）。

状态：本版同步到后端契约 v1.9（#56，契约文档 sha256 前 12 位 `d170ddf76136`）；此前 v1.8：#47，已合入 main `400c9ca`，契约文档 sha256 前 12 位 `0b911956422d`；此前 v1.7：#40，已合入 main `7170267`，契约文档 sha256 前 12 位 `16b9ab147d0b`；此前 v1.6：#39，已合入 main `bc0e42e`，契约文档 sha256 前 12 位 `8266104edbc6`；此前 v1.5：#28，已合入 main `8c37d80`；#31，已合入 main `0a74689`；#37，已合入 main `47f537e`；契约文档 sha256 前 12 位 `1cb9ca05883c`，见 [docs/contract.md](contract.md)），此前同步到 v1.4（#23，已合入 main `506d307`，契约文档 sha256 前 12 位 `096b4e79a876`）以及 v1.2、v1.3；并合入 UI 线框（见 §12）。契约 §11 各项经 PM 审阅同意；原 3 个待定项按默认冻住；此前 SPEC 与契约的差异已由 PM 逐条定案。字段级细节以 `docs/contract.md` 为准。

## 1. 范围

多用户工时账本。员工打卡、提交报销；管理员管理成员、审阅和修改工时；管理员可生成匿名可访问的只读展示页给甲方看。

已定（Panda，2026-12-13）：
- 展示页只显示时长，不显示任何金额；报销不上展示页。
- 「用户管理」指账号、角色、一次性注册码与注册引导。

默认（PM，Panda 可随时改）：新仓库，线上 Worklog 不动，打卡页可参考复用 `PandaQuQ/worklog` 的代码（来源写进提交说明，不复用算钱逻辑）；手机优先，电脑可用；沿用工时账本视觉风格；展示页默认用独立子域名，应用按路径 `/s/*` 识别展示页，不依赖主机名，两个主机名指向同一个服务；不改现有隧道的登录规则（Cloudflare 侧由 Panda 手动操作）。

其他已定：
- v1 不存时薪，没有 rates 表；展示页永远不含金额（PM，2026-12-13）。
- 报销可上传收据：jpeg/png/webp/pdf，单个最大 5 MiB，存本地磁盘（PM，2026-12-13）。
- 打卡记录提交（clock-out）后不能改，只能走修改申请或由管理员直接改（PM，2026-12-13）。

## 2. 角色

| 角色 | 说明 |
|---|---|
| 管理员 | 管理成员、注册码、工时、报销、修改申请、展示页。可以有多个。第一个管理员由服务器上的 bootstrap CLI 生成的一次性管理员注册码创建（见 §7.1）。 |
| 员工 | 打卡、看自己的记录、提交报销和修改申请。 |
| 匿名访客 | 持展示链接，只读访问该展示页。无账号。 |

## 3. 权限表

| 资源 | 管理员 | 员工 | 匿名（展示链接） |
|---|---|---|---|
| 成员账号 | 增加、停用、改角色（可加管理员）；查看成员列表 | 看自己的资料（`GET /api/me`）；成员列表仅管理员，员工调用 `GET /api/users` 返回 404 | 无 |
| 注册码 | 生成、看状态、撤销 | 注册时用一次 | 无 |
| 密码重置码 | 为任意成员生成一次性 `password_reset` 码 | 忘记密码时兑换一次 | 无 |
| 两步验证 | 管理自己的；重置他人的两步 | 管理自己的（可选开启） | 无 |
| 恢复码 | 查看/重新生成自己的 | 查看/重新生成自己的 | 无 |
| 会话 | 登出自己的所有设备；撤销他人会话 | 登出自己的所有设备 | 无 |
| 打卡记录 | 看、改、代建、作废任何人的（含自己的）；给自己打卡 | 打卡、看自己的；提交后不能改 | 只看链接选定成员和时间段的时长 |
| 报销 | 看、改、审批 | 提交、看自己的及状态；提交后不能改 | 无 |
| 修改申请 | 看、批准、驳回；不能发起（直接改，写审计）；不能批准或驳回自己的（v1.5） | 对自己的记录发起、看状态、撤回未处理的 | 无 |
| 修改记录（审计日志） | 看 | 无 | 无 |
| 汇总 | 任意成员 | 只看自己 | 只看链接选定范围 |
| 账本时区 | 改 | 无 | 无 |
| 展示页 | 创建（选成员和时间段）、看列表、改标题和过期、撤销 | 无 | 只读：每人一个标签页 + 总计页 |

### 3.1 规则

1. 最后一个管理员不能被停用或降级，接口直接拒绝：`409 last_admin`。停用或降级自己也算在内。
2. 员工可撤回尚未处理的修改申请；已批准或驳回的不能撤回。
3. 管理员每次修改工时都留修改记录（改了什么、谁改、何时改），仅管理员可见，不上展示页。
4. 注册码一次性：用后作废，带过期时间，可撤销，库里只存哈希。
5. 展示链接不可猜，可撤销、可设过期；内容固定为创建时选定的成员和时间段。展示链接和注册码一样只显示一次，丢了就撤销旧的，再新建一个。
6. **显示名唯一**（v1.1）：显示名在全部用户里唯一，已停用的也算。原因是展示页的成员创建后不可改，停用的人仍会出现在旧展示页上，名字被别人复用的话甲方分不清是谁。比较规则是去掉首尾空白后不区分大小写。重名返回 `409 display_name_taken`，适用于注册、`PATCH /api/me`、`PATCH /api/users/:id`，以及生成注册码时填写的预设显示名。兑换时重名会整体回滚，码不被消耗。
   实现：`display_name_norm` 由应用计算，即 `NFKC(trim(display_name)).toLowerCase()`；不用 SQLite 的 `lower()`，它只处理 ASCII（PM，2026-12-13；契约 v1.2 已改正）。
7. 管理员专用接口对员工一律返回 `404 not_found`，与资源不存在相同，不泄露接口存在性（v1.3）。
8. 员工的查询由服务端强制限定为自己的数据；访问别人的资源一律返回 `404 not_found`，不用 403，避免泄露存在性。前端隐藏按钮只是体验，不是权限控制。
9. 列表接口的范围（v1.5）：员工调 `GET /api/time-entries`、`GET /api/reimbursements`、`GET /api/change-requests` 时，不传 `userId` 或 `requesterId` 只返回自己的记录；传自己的 id 可以；传别人的 `userId` 或 `requesterId` 返回 `404 not_found`。管理员调 `GET /api/time-entries` 不带 `userId` 时，返回全部用户的记录。

## 4. 数据模型概览

一个部署对应一本账。字段与约束见 `docs/contract.md` §1。v1.2 和 v1.3 起，契约补全了此前未定义的响应结构，其中 v1.3 补了 WebAuthn 接口的请求、通行密钥列表和重新生成恢复码：注册码列表项、展示页列表项、`changeRequest`、`auditRow`、注册返回的 `user`、两个 totals 接口的响应体、TOTP confirm 和通行密钥绑定的响应。v1.4 起，报销状态增加 `void`，`details.conflicting.endedAt` 在冲突记录进行中时为 `null`（经 PM 批准的一次性例外）。v1.5 起，报销增加必填的 `category` 和收据元数据 `receipt: {mime, sizeBytes} | null`；返回单个修改申请的成功响应都包装为 `{changeRequest}`（见 §8）。字段级定义见 [docs/contract.md](contract.md) §5。

| 表 | 内容 |
|---|---|
| `users` | 成员：邮箱（只用于登录）、显示名及用于唯一性比较的 `display_name_norm`、角色、状态、argon2id 密码哈希、界面时区、是否必须两步。只停用，不物理删除。 |
| `sessions` | 登录会话：token 哈希、用户、状态（`mfa_pending` / `enroll_required` / `active`）、空闲与绝对过期、撤销时间。 |
| `registration_codes` | 一次性码：signup 与 `password_reset` 两类，只存 SHA-256，带预设角色、过期、使用与撤销记录。 |
| `time_entries` | 打卡记录：起止时间（精确到分钟）、时长、项目、备注、状态（open/closed/void）、来源（员工打卡/管理员代建）、版本号。 |
| `reimbursements` | 报销：金额（整数最小单位）、币种、消费日、说明、收据、状态（submitted/approved/rejected/void，v1.4 起）。v1.5 起增加类别 `category`（`transport`、`meals`、`lodging`、`supplies`、`other` 之一，NOT NULL）。不进任何展示页接口。 |
| `files` | 收据文件：类型、大小、哈希、存储位置。v1.4 起存储键形如 `files/<ULID>`，不带扩展名，绝不使用客户端提供的文件名；文件放在 web 根之外，权限 `0600`。 |
| `change_requests` | 修改申请：申请人、目标（打卡或报销）、操作（修改/作废）、提议改动、基准版本、理由、状态、审批人、改前/改后。 |
| `share_pages` / `share_page_users` | 展示页：token 哈希、标题、日期区间、过期、撤销、访问次数；以及选定成员与排序。 |
| `user_totp` | TOTP 密钥（加密存储）、确认时间、防重放步长。 |
| `webauthn_credentials` | 通行密钥凭据。 |
| `recovery_codes` | 恢复码哈希，一次 10 个，重新生成即作废旧的。 |
| `auth_challenges` | WebAuthn 一次性挑战，5 分钟过期。 |
| `auth_throttle` | 限频与锁定计数。 |
| `idempotency_keys` | 打卡幂等键及首次响应，保留 24 小时。 |
| `settings` | 账本级设置，目前只有账本时区（默认 `Europe/London`）。 |
| `audit_log` | 只追加的审计日志，改工时等记录改前/改后；不记密码、token、码的明文和 TOTP 密钥。 |

## 5. 展示页

- 每个选定成员一个标签页，显示其在选定时间段的时长。
- 总计页：每人合计、按天明细、全员总计一行。
- 不显示任何金额（时薪、加班费、报销）。

补充规则（契约 `docs/contract.md` §6）：
- **内容范围**：只统计已提交（closed）的记录；进行中和已作废的不计入、不出现。v1 只显示显示名和时长；不显示项目名、金额、邮箱、真实用户 ID、备注、报销和审计。成员用页内临时 key 标识。
- **失效**：未知、已撤销、已过期的链接返回同一个 `404`，响应体和响应头相同，页面统一显示「链接无效或已撤销」。
- **创建后不可改成员和区间**：只能改标题和过期时间；要换成员或区间就新建一个并撤销旧的。
- **过期**：默认创建后 30 天，管理员可另行设定，也可选「永不过期」。撤销立即生效。
- **链接**：token 256 位随机，明文和完整链接只在创建响应里出现一次；列表不返回 token。链接和注册码一样只显示一次，丢了就撤销，再新建一个（PM 批准的 UI 决定）。
- **响应头与防泄露**：`/s/*` 页面的 HTML 和展示页 JSON 都带 `Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`、`Cache-Control: no-store`（token 在页面自己的 URL 里）；全站其他页面默认 `Referrer-Policy: strict-origin-when-cross-origin`。不加载第三方资源；按 IP 对连续 404 限频。
- **域名**：默认用独立子域名，由 Panda 在 Cloudflare 手动配置。
- **访问记录**：单次访问不写审计，只累计访问次数和最近访问时间，供管理员查看甲方是否打开过。

## 6. 时间规则

- 按天归属由后端计算，使用账本统一时区（默认 Europe/London）。接口直接返回按天汇总好的数据，前端不按访客浏览器时区切分。员工端的日期和时间也一律按 Europe/London 显示，不按设备时区（PM 批准的 UI 决定）。
- 跨午夜的打卡拆到两天分别计入；记录本身仍是一条。
- 打卡时间由服务器决定，客户端不能传打卡时刻；秒截断到分钟，时长为整数分钟，拆天后各天分钟数之和等于总分钟数。
- 同一用户的记录不得时间重叠，冲突返回 `409 entry_overlap`。同一人同时最多一条进行中的记录。v1.1 起 `entry_overlap` 的 `details.conflicting` 带冲突记录的 `{id, startedAt, endedAt}`；冲突记录一定属于同一用户。
- **重叠规则**（v1.4）：按半开区间 `[startedAt, endedAt)` 判断，首尾相接（一条的结束等于另一条的开始）不算重叠。进行中（open）的记录按 `[startedAt, +∞)` 参与判断。只有 open 和 closed 参与，void 不参与。
- **时间上限**（v1.4）：管理员新建、管理员修改，以及修改申请 `proposedDiff` 里的 `startedAt`、`endedAt`，都必须不晚于服务器当前分钟（秒截断后比较），否则返回 `422 validation_failed`，`details.field` 为 `startedAt` 或 `endedAt`；批准修改申请时再校验一次。v1.5 起，这类时间校验的 `422` 在 `details.field` 之外增加 `details.reason`：`startedAt` 或 `endedAt` 晚于服务器当前分钟时为 `'after_now'`（见下文）。因此上班和下班用的服务器时间不会与已存记录重叠，打卡接口不会返回 `entry_overlap`。
- 冲突记录是进行中的记录时，`details.conflicting.endedAt` 为 `null`（v1.4，共享类型 `TimeEntryRange.endedAt` 为 `IsoMinute | null`）。
- **不满 1 分钟**：下班时截断到分钟后结束时间不晚于开始时间（不满 1 分钟），返回 `409 entry_too_short`，进行中的记录保留，前端提示「不到 1 分钟，没有记录」。
- 管理员直接新建或修改工时、修改申请的 `proposedDiff` 里，结束时间不晚于开始时间（`endedAt <= startedAt`）时，返回 `422 validation_failed`，`field: endedAt`；批准时再校验一次。
- **时间校验的原因**（v1.5）：上述时间校验的 `422 validation_failed` 增加 `details.reason: 'before_start' | 'after_now'`：给出的 `endedAt <= startedAt` 时为 `'before_start'`（`details.field = 'endedAt'`）；`startedAt` 或 `endedAt` 晚于服务器当前分钟时为 `'after_now'`。同一个值两条都违反时，先报 `after_now`。适用于管理员新建、管理员修改和修改申请的 `proposedDiff`，批准修改申请时的再次校验也一样。下班接口的 `409 entry_too_short` 不是 `422`，不带 `reason`。
- **服务器时间**：打卡状态、上班、下班的返回都带 `serverNow`（ISO 8601，精确到毫秒），打卡相关 409 的 `details` 里也带。只用于前端校正本机时钟、显示进行中的计时，不落库。
- 忘记下班：服务端不自动关闭进行中的记录。员工先下班，再发修改申请更正时间。
- 区间的起止日期按账本时区解释，含首尾，跨度最多 366 天。v1.4：列表接口的 `from`、`to` 各自可选，只有两个都给时才检查 `400 range_invalid`。区间边界上跨界的记录只计区间内的部分。
- 夏令时按本地午夜的实际时刻切分。
- 总计（v1.4）：在 M3 实现账本时区设置之前，总计和跨午夜切分都使用默认账本时区 `Europe/London`。
- 改账本时区追溯全部历史（v1.6）：修改账本时区（`ledgerTimezone`）会按新时区重新划分所有历史记录的每日和每周汇总，包括已经分享出去的 M4 展示页的汇总。工时列表和审计日志的 `from`/`to` 边界、`GET /api/me` 返回的 `ledgerTimezone`、M4 展示页的汇总都按当前的 `ledgerTimezone` 计算。汇总不落库、按需计算，没有缓存。每天的分钟数保持整数，各天之和等于总分钟数（契约 §6.3 第 7 条、§5.6）。
- 展示页页头的时区（v1.7）：展示页响应里页头的 `page.timezone` 是当前账本时区 `settings.ledger_timezone`。修改账本时区后，已经分享出去的展示页的页头时区和汇总都按新时区计算（契约 §6.2）。
- 用户时区（v1.7）：`users.timezone` 是保留字段，只影响该用户自己界面的默认显示，M3 起不参与按天划分和任何汇总（契约 §7）。
- 下班打卡使该记录 `version+1`（v1.4）。在进行中的记录上发起、下班前未处理的修改申请，批准时会得到 `409 target_changed`。

## 7. 注册码、注册引导与密码重置

### 7.1 第一个管理员

服务器上执行 CLI `bootstrap-admin`，仅当库里没有启用的管理员时可用。它生成一枚预设角色为管理员、24 小时有效的一次性注册码，只打印一次。之后走 §7.2 的正常引导。没有 HTTP 入口，不在环境变量或仓库里放初始密码。所有管理员都丢失两步验证时，用 CLI `reset-mfa` 恢复。

### 7.2 注册码与引导

员工第一次打开注册链接到完成第一次打卡，不超过 3 步（管理员额外一步设置两步验证）：输入注册码 → 设置账号和密码 → 首次打卡。页面见 §12。

- 注册码 150 位随机，只存哈希，明文只在创建时显示一次；默认 72 小时过期，最长 30 天。未知、已用、已撤、已过期统一返回 `invalid_code`，界面统一显示「这个码无效或已失效」，注册码和重置码共用这一句（PM 批准的 UI 决定）。
- 兑换在一个事务内完成；兑换失败（例如邮箱已被占用或显示名重名）时整体回滚，码不会被消耗。
- 第 1 步可先校验码（不消耗）。v1.1 起预检 `POST /api/auth/register/check` 接受注册码和重置码，返回 `kind`（`signup` 或 `password_reset`）；`presetRole`、`presetDisplayName` 只在 `signup` 时出现，重置码省略这两个字段。只有持有效码的人能看到 `kind`。前端按 `kind` 进入注册，或在同一页设置新密码。
- 第 2 步填写邮箱、显示名、密码和时区。显示名重名时在显示名输入框下提示「这个名字已经有人用了，换一个吧」。在 `/redeem` 兑换注册时撞名，页面同时提示「你的码仍然有效，已经帮你留着」（02e）。
- **管理员**：设完密码后必须绑定 TOTP 或通行密钥，并保存恢复码，不能跳过。绑定前的会话只能调用绑定接口。
- **恢复码**：用户绑定第一种两步方式时返回 10 个恢复码，明文只显示一次，之后进恢复码页（03d）。第一种方式不论是 TOTP 还是通行密钥，规则相同；之后再加的两步方式不再返回恢复码。若会话处于 `enroll_required`，绑定成功后转为 `active`。通行密钥绑定成功的响应里，`id` 是凭据行的 id，与 `DELETE /api/auth/webauthn/credentials/:id` 用的是同一个。响应结构见 [docs/contract.md](contract.md) §5.1。
- **员工**：两步验证可选，可在设置里随时开启。
- 管理员不能删除自己最后一种两步验证方式（`409 mfa_last_method`）。移除 TOTP 用 `DELETE /api/auth/totp`，当前密码放在 JSON body `{currentPassword}` 里（v1.3）。
- **重新生成恢复码**：需要 `active` 会话，提交当前密码，加上 `totpCode` 或 `webauthnResponse` 二者之一且只能一个，否则返回 `422 validation_failed`。成功后返回 10 个新恢复码，明文只显示一次，旧恢复码全部作废。入口在安全设置 50a：先输密码，再做一次两步验证，不另加屏。
- **通行密钥列表**：不分页，`nextCursor` 恒为 `null`；不列已撤销的凭据；按创建时间从新到旧排序。绑定时的 `name` 可选，最多 60 字。结构见 [docs/contract.md](contract.md) §3.2。

### 7.3 忘记密码

没有邮件通道。管理员为成员生成一次性 `password_reset` 码并线下交给对方；成员在 `/redeem` 兑换该码（与注册码同一个页面）并设置新密码。成功后撤销该成员的所有会话，下次登录照常过两步验证。`password_reset` 码与注册码一样只存哈希、一次性、带过期、可撤销。

v1.3：重置码默认 24 小时有效，最长 72 小时。同一用户同一时刻最多只有一个有效的重置码；签发新码时先撤销该用户旧的有效重置码，每撤销一个写一条审计 `regcode.revoked`（`kind=password_reset`，带 `target_user_id`）。

## 8. 修改申请

状态：`pending` → `approved` / `rejected` / `withdrawn`。详见 `docs/contract.md` §5.8。

| 当前 | 动作 | 执行者 | 条件 | 结果 |
|---|---|---|---|---|
| — | 创建 | 员工 | 目标是自己的；目标上没有 pending 申请 | pending |
| pending | 撤回 | 申请人 | 仍为 pending | withdrawn |
| pending | 驳回 | 管理员 | 必填备注 | rejected |
| pending | 批准 | 管理员 | 不是自己的申请；目标版本与提交时一致 | approved，同一事务内应用改动并记录改前/改后 |
| pending | 批准，但应用后与同一用户其他记录重叠 | 管理员 | 重叠 | 不变，仍为 pending，返回 `409 entry_overlap`，`details.conflicting` 带冲突记录 |
| pending | 批准，但目标已变 | 管理员 | 版本不一致 | 不变，返回 `409 target_changed`；管理员驳回，员工重新申请 |
| 终态 | 任何 | — | — | `409 change_request_not_pending` |
| pending | 批准，但目标已作废 | 管理员 | 目标（工时记录或报销）已是 `void` | 返回 `409 target_changed`；目标被作废时 `version` 已经增加，沿用现有的版本检查（v1.4） |

- 同一条记录同时只能有一条 pending 申请（`409 change_request_pending`）。
- 响应包装（v1.5）：所有返回单个修改申请的成功响应都包装为 `{changeRequest}`：创建返回 `201 {changeRequest}`；详情（`GET /api/change-requests/:id`）、撤回、批准、驳回返回 `200 {changeRequest}`。列表仍为 `{items:[changeRequest], nextCursor}`，列表项是 changeRequest 本身。
- 报销的 `proposedDiff`（v1.5）：白名单为 `amountMinor, currency, expenseDate, description, receiptFileId, category`。`category` 的规则同创建：必须在枚举内，不能为 `null`，否则 `422 validation_failed {field:'category'}`。管理员直接修改报销（`PATCH /api/admin/reimbursements/:id`）用同一份白名单，也可以改 `category`。
- 管理员不能发起修改申请，需要改时直接改并写审计。v1.4：管理员调用 `POST /api/change-requests` 返回 `404 not_found`。撤回只看申请人，不看申请人当前的角色。
- 对已经是 `void` 的目标（工时记录或报销）发起修改申请，返回 `422 validation_failed {field:'targetId'}`（v1.4）。
- 批准 `op:'void'` 的申请（v1.4）：工时记录置为 `void`；报销置为 `status='void'`；两者都 `version+1`，并记录改前/改后和审计。管理员可以给自己打卡，也可以直接改自己的工时，以审计兜底。
- 管理员不能批准自己的申请（`403 self_approval_forbidden`）。这一条只防一种情况：员工升为管理员后，批准自己当员工时提的旧申请。契约 §11 第 7 条原文保留这一说法，并补充：「v1.5：范围扩大为所有本人的修改申请和报销，批准、驳回都适用，见 §4。」
- 本人的修改申请和本人的报销（v1.5）：管理员批准或驳回本人的修改申请，以及批准或驳回自己的报销，都返回 `403 self_approval_forbidden`，按契约 §4 执行。因此只有一个管理员时，他自己的修改申请和报销没有人能审批。
- 申请可针对打卡记录或报销，操作可以是修改或作废。
- v1.1 起，凡返回打卡记录的接口都带 `latestChangeRequest: {id, status, updatedAt} | null`，即该记录最近一条修改申请（任何状态），没有则为 `null`。「最近」按申请的创建时间取。`updatedAt` 是申请的处理时间，仍为 pending 时是提交时间。前端据此显示记录上的申请状态。
- v1.2 起，凡返回报销（reimbursement）的接口都带同样语义的 `reimbursement.latestChangeRequest`。报销自身的 `status`（`submitted` 已提交、`approved` 已通过、`rejected` 已驳回、`void` 已作废，`void` 为 v1.4 新增）是管理员对报销的审批结果，与修改申请的状态是两回事；界面上两者分开显示，可以同时出现。
- 报销列表（16b）只在 `latestChangeRequest.status='pending'` 时显示「已在审批中」标签；`approved`、`rejected`、`withdrawn`、`null` 都不打标签。
- 报销详情（17a）的入口按 `latestChangeRequest` 决定：`pending` 显示灰色的「已在审批中」和「撤回申请」；`rejected` 显示「再发一个申请」，修改申请卡片里加一行灰色小字「上次修改申请被驳回」和时间，时间取 `updatedAt`；其他情况显示「申请修改」。
- 作废记录的列表（v1.4）：`GET /api/time-entries` 和 `GET /api/reimbursements` 默认不含 `void` 的记录（员工和管理员一样），显式带 `?status=void` 才列出；记录的所有者仍可以按 id 读取自己的 void 记录。
- 管理员对已作废的记录（v1.4）：管理员修改或作废已经是 `void` 的工时记录或报销（`PATCH /api/admin/time-entries/:id`、`POST /api/admin/time-entries/:id/void`、`PATCH /api/admin/reimbursements/:id`、`POST /api/admin/reimbursements/:id/decision`），返回 `422 validation_failed`，`details.field = 'status'`。
- 管理员新建、修改、作废工时和修改报销时，`reason` 必填，1–500 个字符（v1.4）。报销审批可以重复做：已 approved 或 rejected 的报销可以再次审批，每次决定都写审计并使 `version+1`；已 void 的除外。
- 收据（v1.4）：`POST /api/files` 使用 `multipart/form-data`，恰好一个名为 `file` 的文件 part，没有其他 part；缺少或多出 part 返回 `422 validation_failed {field:'file'}`。单个文件最大 5 MiB（5,242,880 字节），超过返回 `413 file_too_large`。类型按文件内容（魔数）判断，不信客户端的 `Content-Type` 和文件名，只允许 jpeg、png、webp、pdf，其他返回 `415 unsupported_file_type`。存储的文件名绝不使用客户端提供的名字。下载文件名固定为 `receipt-<id>.<ext>`。`receiptFileId` 必须是报销所有者自己上传的文件，否则 `422 validation_failed {field:'receiptFileId'}`。`expenseDate` 必须是真实存在的日历日期，允许未来日期。上传被提前中止时（`413 file_too_large`，或上传的 `422 validation_failed {field:'file'}`），响应带 `Connection: close`；服务不再读取剩余的请求体，完整发出 JSON 错误后先半关闭连接，约 2 秒后销毁连接（#34）。
- 报销类别和收据元数据（v1.5）：`POST /api/reimbursements` 必填 `category: 'transport' | 'meals' | 'lodging' | 'supplies' | 'other'`，缺失或不在枚举内返回 `422 validation_failed {field:'category'}`。所有返回报销的接口都带 `category`（不为空）和 `receipt: {mime, sizeBytes} | null`。`receipt` 是所附收据文件的类型和大小：`receiptFileId` 为 `null` 时 `receipt` 为 `null`；`mime` 是 `image/jpeg`、`image/png`、`image/webp`、`application/pdf` 之一；`sizeBytes` 是字节数。客户端提供的文件名仍然不存储、不返回。
- 幂等键（v1.4）：`Idempotency-Key` 为 1–128 个字符，只含 `[A-Za-z0-9_-]`，UUID 满足要求；缺失或格式不符都返回 `400 idempotency_key_required`。
- 管理员直接修改不经申请，必须填原因，写审计；若该记录上有 pending 申请，申请不会自动处理，之后批准会因 `target_changed` 失败。
- 空的管理员修改（v1.5）：`PATCH /api/admin/time-entries/:id` 和 `PATCH /api/admin/reimbursements/:id` 的请求体里如果没有任何可改字段（工时：`startedAt`、`endedAt`、`project`、`note`；报销：§5.5 白名单里的字段），只有 `reason`（以及工时的 `expectedVersion`），返回 `422 validation_failed {field:'body'}`。与 §5.5 修改申请的规则（diff 必须至少改动一个值）一致：如果带上来的可改字段与当前值比较后都没变，也算空 PATCH，返回同样的 `422 validation_failed {field:'body'}`，目标不变，不写审计行。如果至少有一个字段的值真的变了，只更新真正变了的字段，审计的 before/after 也只记录这些字段。审计也记派生字段（`durationMinutes`、`status`），但只在其值真的变了时才记；例如时间改了但时长没变，就不记 `durationMinutes`。这属于契约「只记录真正变了的字段」的范围。例：给进行中（open）的记录补上 `endedAt`，审计记 `endedAt`、`status`（open→closed）和 `durationMinutes`；只改 `note`，审计只记 `note`。
- 总计的 `userIds`（v1.5）：`GET /api/admin/totals` 的 `userIds` 里有不存在的用户 id 时，返回 `422 validation_failed {field:'userIds'}`；省略 `userIds` 表示统计全部用户。
- 总计 `userIds` 的上限（v1.5，#31）：`GET /api/admin/totals` 的 `userIds` 最多 200 个 id（按逗号拆分、去掉空白并去重后计数）；超过 200 个返回 `422 validation_failed`，`details.field = 'userIds'`。给了 `userIds` 但去掉空白后为空（例如 `?userIds=`）时，也返回同样的 `422 validation_failed`，`details.field = 'userIds'`。
- 修改申请的审计归属（v1.5）：修改申请的审计行（`change_request.created/withdrawn/approved/rejected`）挂在目标记录上：`target_kind` 和 `target_id` 是那条工时记录或报销，不是修改申请本身；修改申请的 id 写在 `meta.change_request_id` 里。这样按 `targetKind`/`targetId` 查审计日志时，一条记录的历史（包括针对它的修改申请）是完整的（契约 §1.10）。

- `action` 的取值和 `targetKind` 见契约 §5.6 v1.5 第 12 项；中文名见 §12.2。

## 9. 会话

| 角色 | 空闲过期 | 绝对过期 |
|---|---|---|
| 管理员 | 12 小时 | 7 天 |
| 员工 | 7 天 | 30 天 |

- cookie `__Host-sid`：`HttpOnly; Secure; SameSite=Lax`；token 只存哈希。
- 两步验证未完成的会话（`mfa_pending` / `enroll_required`）10 分钟过期。
- 写请求带 CSRF token 并校验 `Origin`，请求体只接受 `application/json`。唯一例外是 `POST /api/files`，它接受 `multipart/form-data`；这个例外只放宽 JSON Content-Type 这一条，`X-CSRF-Token` 和 `Origin` 校验仍然必须通过（v1.4）。CSRF 校验失败返回 `403 csrf_invalid`，前端只在收到这个码时重新拉 `/api/me` 再重试一次。
- 没有会话、会话过期或被撤销时返回 `401 unauthenticated`，前端跳登录页。会话处在 `mfa_pending` 或 `enroll_required` 时调用其他接口返回 `403 mfa_required`，`details.state` 标明状态。
- `403 mfa_required` 按 `details.state` 跳转：`enroll_required` 去 `/login?step=enroll`（03e），`mfa_pending` 去 `/login?step=mfa`（04f）。不新增 HTML 入口，仍是 5 个。完成后回到原来的页面。
- 服务端判断顺序：先 401，再 `csrf_invalid`，再 `mfa_required`，最后才是资源和角色检查（404 等）。
- **会话查询**（v1.3）：`GET /api/auth/session` 在 `mfa_pending`、`enroll_required`、`active` 三种会话状态下都能调，只返回 `{state, methods, csrfToken}`，不含用户资料。没有会话、会话过期或被撤销时返回 `401 unauthenticated`。`methods` 只在 `mfa_pending` 时非空，其他状态为 `[]`。`GET /api/me` 不变，仍只接受 `active` 会话，`mfa_pending` / `enroll_required` 继续返回 `403 mfa_required`。
- 前端流程：在 `/login?step=mfa` 或 `/login?step=enroll` 刷新页面后，先调 `GET /api/auth/session` 取回登录状态和 CSRF token。`403 mfa_required` 的 `details` 不带 `csrfToken`。如果 `session` 返回 401，回到 `/login`，显示 04e「登录已过期」，不要显示成通用错误。
- **token 轮换**（v1.3）：会话每次升级为 `active`（`mfa_pending→active` 和 `enroll_required→active`）都在同一行会话上换发新的会话 token，防止会话固定。旧 cookie 立即失效，调用返回 401；新 token 通过 `Set-Cookie` 下发。TOTP confirm 和通行密钥绑定成功的响应总是带 `csrfToken`。
- 「登出所有设备」撤销该用户全部会话；改密码、被停用、被重置两步、用重置码改密码时也撤销会话。
- 时长为 PM 已同意的值。

## 10. 安全

公网直接开放，不套 Cloudflare Access，安全由应用自己负责（Panda，2026-12-13）。详细条目以 `docs/contract.md` §8 为准。

- 密码用 Argon2id 哈希。
- 两步验证：管理员必开，用 TOTP 或通行密钥（passkey），注册引导里不能跳过；员工可选。
- 会话：HttpOnly + Secure + SameSite cookie；写操作防 CSRF；管理员会话短过期，可一键登出所有设备。
- 防爆破：登录、注册码兑换、两步验证限速，连续失败临时锁定；失败提示统一，不区分账号错还是密码错。v1.1 起，每个 `429 too_many_attempts` 都带响应头 `Retry-After`（秒）和 `details.retryAfterSeconds`（向上取整，至少 1；同时触发多个限制时取最长的等待），前端据此显示「请 N 分钟后再试」。按账号的锁定以规范化后的邮箱为键，账号不存在也照样计数和锁定，所以返回剩余秒数不会暴露账号是否存在。应用自己的限频必须有。Cloudflare 免费版限速规则是建议的外层，由 Panda 手动配置；应用不依赖外层。
- Turnstile 只放在登录、注册、兑换三个入口，后端校验。密码重置码与注册码一样在 `/redeem` 兑换，因此也受 Turnstile 保护；没有单独的 `/reset` 入口。站点密钥在运行时从 `GET /api/config` 的 `turnstileSiteKey` 读取，不在构建时写入，因此同一个镜像可以部署到任何环境；密钥由 Panda 放进服务器环境变量，不进仓库。读不到 Turnstile key（`GET /api/config` 失败或返回空 key）时，原来的灰框里显示「人机验证暂时不可用，请稍后刷新再试。」，提交按钮灰掉；不用红色报错，也不弹 toast（UI 决定）。此时不产生 token，不放行。后端实现 `/api/config` 之前，登录、注册、兑换三个入口都会是这一状态。
- 注册码与展示链接：至少 128 位随机，只存哈希。展示页的 HTML 和 JSON 都带 `noindex`、`Referrer-Policy: no-referrer`、`no-store`，不引第三方资源；失效时统一显示「链接无效或已撤销」。
- 全站：CSP 不允许 inline script，`frame-ancestors 'none'`，HSTS。`style-src-attr 'unsafe-inline'` 只放行元素上的 `style=` 属性，`<style>` 标签和内联脚本仍被挡。
- CSP 按 HTML 入口分，不按前端路由分。入口为 `/`（应用）、`/login`、`/register`、`/redeem`、`/s/*`（展示页），入口之间整页跳转。只有 `/login`、`/register`、`/redeem` 的 CSP 放行 `challenges.cloudflare.com`；展示页入口不打包登录相关代码。
- 审计日志：登录、改工时、生成注册码和展示链接；修改记录仅管理员可见。
- 密码重置码的生成、使用、撤销记为 `regcode.created/redeemed/revoked`，`details.kind` 必填（`signup` 或 `password_reset`），重置码另带 `target_user_id`；重置成功另写 `user.password_reset`。管理员重置他人两步记为 `mfa.reset_by_admin`。
- 每日备份数据库。

## 11. 错误码摘要

错误统一为 `{"error":{"code":"...","message":"中文提示","requestId":"..."}}`。完整列表见 `docs/contract.md`。

| HTTP | code | 含义 |
|---|---|---|
| 400 | `invalid_code` | 注册码或重置码无效（未知、已用、已撤、已过期，不区分） |
| 422 | `weak_password` | 密码不合策略（12–128 字符，拒绝常见弱密码） |
| 400 | `turnstile_failed` | 人机验证失败或不可用（不可用时拒绝） |
| 400 | `range_invalid` | 日期区间非法（起晚于止，或超过 366 天） |
| 422 | `validation_failed` | 参数校验失败；管理员新建/修改或修改申请中 `endedAt <= startedAt` 时 `field: endedAt`。v1.4 起还包括：时间晚于服务器当前分钟时 `field` 为 `startedAt` 或 `endedAt`；上传文件缺少或多出 part 时 `field:'file'`；收据文件不属于报销所有者时 `field:'receiptFileId'`；对已作废目标发起申请时 `field:'targetId'`；管理员操作已作废记录时 `field:'status'`。v1.5 起：`startedAt`/`endedAt` 的时间校验另带 `details.reason`（`'before_start'`：`endedAt <= startedAt`；`'after_now'`：晚于服务器当前分钟；两者都违反时先报 `after_now`）；报销的 `category` 缺失、不在枚举内或为 `null` 时 `field:'category'`；管理员 PATCH 为空（没有可改字段，或带上来的字段值都没变）时 `field:'body'`；`GET /api/admin/totals` 的 `userIds` 含不存在的用户 id、按逗号拆分、去掉空白并去重后超过 200 个、或给了但去掉空白后为空时 `field:'userIds'` |
| 400 | `idempotency_key_required` | 打卡请求缺 `Idempotency-Key`，或格式不符（v1.4：1–128 个字符，只含 `[A-Za-z0-9_-]`） |
| 401 | `unauthenticated` | 没有会话、会话过期或被撤销；前端跳登录页 |
| 401 | `invalid_credentials` | 登录失败（账号不存在、密码错、已停用，不区分） |
| 401 | `invalid_mfa_code` | 两步验证码或恢复码错误 |
| 403 | `csrf_invalid` | CSRF token 不对或缺失、`Origin` 不对；前端重新拉 `/api/me` 再重试一次 |
| 403 | `mfa_required` | 会话处于 `mfa_pending` 或 `enroll_required` 时调用其他接口，`details.state` 标明状态 |
| 403 | `self_approval_forbidden` | 批准自己的修改申请（只防员工升为管理员后批自己的旧申请）。v1.5 起：批准或驳回本人的修改申请、批准或驳回自己的报销，都返回此码 |
| 404 | `not_found` | 资源不存在，或不是自己的；展示链接无效、已撤销、已过期；员工调用管理员专用接口（如 `GET /api/users`） |
| 500 | `internal_error` | 未预期的服务端错误；响应只有 `code`、`message`、`requestId`，不带堆栈和内部信息。界面显示兜底文案「出了点问题，请稍后再试。」，不显示后端 `message`；网络失败也用这一句；两种情况都不显示 `requestId` |
| 409 | `last_admin` | 操作会使启用的管理员数为 0 |
| 409 | `mfa_last_method` | 删除最后一种两步验证方式 |
| 409 | `already_clocked_in` | 已有进行中的打卡 |
| 409 | `not_clocked_in` | 没有进行中的打卡 |
| 409 | `entry_too_short` | 下班时截断后不满 1 分钟；进行中的记录保留，提示「不到 1 分钟，没有记录」；`details` 带 `serverNow` |
| 409 | `entry_overlap` | 同一用户的记录时间重叠；`details.conflicting` 带冲突记录 `{id, startedAt, endedAt}`，冲突记录进行中时 `endedAt` 为 `null`（v1.4）。批准修改申请时出现也会返回此码，申请保持 pending |
| 409 | `change_request_pending` | 该记录已有待处理的修改申请 |
| 409 | `change_request_not_pending` | 申请已是终态 |
| 409 | `target_changed` | 批准时目标已被改动；目标已作废时也返回此码（v1.4） |
| 409 | `version_conflict` | 管理员直接修改时版本不符 |
| 409 | `code_not_active` | 撤销已使用的注册码 |
| 409 | `email_taken` | 注册时邮箱已被占用 |
| 409 | `display_name_taken` | 显示名与任一用户（含已停用）重复；提示「这个名字已经有人用了，换一个吧」 |
| 413 | `file_too_large` | 收据超过 5 MiB（5,242,880 字节） |
| 415 | `unsupported_file_type` | 收据类型不支持（按文件内容判断，只允许 jpeg、png、webp、pdf） |
| 422 | `idempotency_key_reuse` | 同一幂等键配了不同请求体 |
| 429 | `too_many_attempts` | 触发限频，提示「尝试太频繁，请稍后再试」；带 `Retry-After` 和 `details.retryAfterSeconds` |

## 12. 页面与线框

线框放在仓库的 `docs/wireframes/` 里，由 UI 负责。线框只表达布局、流程和状态，不是最终视觉稿。各错误码对应的界面文案见 UI 线框说明的 §3。

| 分组 | 屏 | 内容 |
|---|---|---|
| M1 兑换、注册、登录 | `/redeem`、`/register`、`/login`；01–04 | 输码（含码无效、限频）、设置账号（含显示名重名）、注册引导第 3 步（员工首次打卡、管理员绑定两步和保存恢复码）、登录（含密码错误、限频、两步验证、会话过期）、兑换重置码和重设成功 |
| 员工 | 10–16、17 | 打卡（未上班、上班中、已下班、不满 1 分钟）、我的记录、修改申请及各状态、提交报销、我的报销、报销详情 |
| 管理员 | 10e、20–28、50 | 管理员给自己打卡、成员与编辑成员、重置码、注册码生成与列表、审批、成员工时与改工时（含修改记录）、展示页列表与创建、撤销、安全设置 |
| 展示页 | 30–33 | 总计标签、成员标签、无记录、链接无效或已撤销、限频、成员较多 |
| 个人资料 | 51 | 修改显示名（含显示名重名） |

线框：M3 的 27 屏在 `docs/wireframes/m3/`（#46），每屏有浅色、深色 × 手机、桌面四种图。M1、M2 的线框还没有放进仓库。以下各屏需要单独说明：

| 屏 | 说明 |
|---|---|
| 02e | `/redeem` 兑换注册时显示名撞名：提示「你的码仍然有效，已经帮你留着」，显示名下提示「这个名字已经有人用了，换一个吧」 |
| 03d | 恢复码：绑定第一种两步方式后显示，TOTP 和通行密钥都一样，不另加屏 |
| 03e | 两步验证绑定：被 `403 mfa_required`（`enroll_required`）带来，即注册引导的安全页，不带步骤条 |
| 04f | 两步验证：被 `403 mfa_required`（`mfa_pending`）带来，即登录的第二步 |
| 16b | 员工报销列表：报销自身的状态和修改申请标签分开显示，可以同时出现；只有 `latestChangeRequest.status='pending'` 时显示「已在审批中」 |
| 17a | 报销详情：修改申请卡片和撤回；上次申请被驳回时显示「上次修改申请被驳回」和时间，时间取 `latestChangeRequest.updatedAt` |
| 23d | 批准时与其他记录重叠：显示「没批准：和 HH:MM–HH:MM 那条记录重叠。」和「查看那条记录」链接，申请保持 pending |

16b 和 17a 依赖 v1.2 的 `reimbursement.latestChangeRequest`，不阻塞 M1。

### 12.1 M1 登录相关界面文案

以下文案以 #19 合入的 `client/src/auth/copy.ts` 和页面代码为准（UI 已签字）。

**#19 新增、此前 SPEC 未收录的文案**（共 9 条：`copy.ts` 中标为 NEW 的 5 条，以及页面组件里的 4 条）：

| 文案 | 出现位置 | 屏 |
|---|---|---|
| 这一项的格式不对，请检查。 | 注册第 2 步提交返回 `422 validation_failed` 时，显示在出错的邮箱或显示名输入框下；出错字段是密码时仍显示弱密码文案；字段不明时显示在页面提示条 | 02a、02c |
| 通行密钥没有验证通过，请再试一次。 | 两步验证用通行密钥时，服务端返回 `401 invalid_mfa_code` | 04d、04f |
| 没能添加通行密钥，请再试一次。 | 绑定通行密钥失败（用户取消系统提示时不显示；服务端错误或网络失败仍用兜底文案） | 03a、03b、03e |
| 已复制 | 恢复码页点「复制全部」成功后的状态提示 | 03d |
| 复制失败，请手动选中复制。 | 恢复码页点「复制全部」失败后的状态提示 | 03d |
| 尝试太频繁，请稍后再试。 | `429 too_many_attempts` 没有给出可用的等待秒数时（缺少 `retryAfterSeconds`、不是有限数或小于 1）的限频提示，不显示倒计时 | 01d、04c |
| 输入保存好的恢复码里的一个。每个只能用一次。 | 用恢复码登录这一步的副标题，标题是「用恢复码」 | 04d |
| 重新输入码 | 注册第 2 步提交返回 `400 invalid_code` 时，提示条里跟在「这个码无效或已失效。…」后面的链接，指向 `/redeem`；此时提交按钮禁用 | 02a、02c |
| 验证器 App 二维码 | 验证器绑定页二维码的无障碍名称（`role="img"` 的 `aria-label`） | 03c |

**两步验证页副标题**：04d 和 04f 的副标题都是「再验证一次，才能继续。」，开了两步验证的员工也一样。

**两步验证失败文案**：两条路径都返回 `401 invalid_mfa_code`，前端按调用的接口选文案。
- 6 位验证码（`POST /api/auth/mfa/totp`）：「验证码不对。」
- 恢复码（`POST /api/auth/mfa/recovery`）：「这个恢复码不对，或者已经用过了。」

这两种 401 都停在当前页显示文案，不当成会话过期，不跳 04e，也不清除会话。只有 `GET /api/auth/session` 本身返回 401 时才回到 `/login` 显示 04e。

### 12.2 M2 界面文案

以下文案由 UI 提出、PM 于 2026-12-13 批准，对应契约 v1.4 的规则。v1.5 相关文案见本节末尾。

| 情况 | 文案 | 位置 |
|---|---|---|
| 时间晚于现在（`422 validation_failed {field}`） | 不能晚于现在。 | 对应字段下 |
| 与进行中的记录重叠（`409 entry_overlap`，`details.conflicting.endedAt` 为 `null`） | 和 09:00 开始、还在进行的那条记录重叠。（09:00 为示例开始时间） | 13e、25b（显示在下班时间框下） |
| 与已结束的记录重叠 | 和 02:00–02:45 那条记录重叠。（照旧） | 13e、25b（显示在下班时间框下） |
| 管理员批准时与已结束的记录重叠（`409 entry_overlap`） | 没批准：和 02:00–02:45 那条记录重叠。后面照旧说明申请还在待处理，附「查看那条记录」链接；「批准」仍然可以点 | 23d |
| 管理员批准时与进行中的记录重叠（`409 entry_overlap`，`details.conflicting.endedAt` 为 `null`） | 没批准：和 09:00 开始、还在进行的那条记录重叠。后面照旧说明申请还在待处理，附「查看那条记录」链接；「批准」仍然可以点 | 23d |
| `413 file_too_large` | 文件超过 5 MB，换一个小点的。 | 15a 收据框下，不弹 toast，已填内容保留 |
| `415 unsupported_file_type` | 只支持 JPG、PNG、WebP 或 PDF。 | 同上 |
| 对已作废的记录操作（`422 validation_failed {field:'status'}`） | 这条已经作废，不能再改。 | 平静的提示，加一个刷新按钮，和 23c 同一套做法 |

作废的报销（`status='void'`）在员工列表里默认不显示，和作废的工时记录一样，不新增屏幕。

PM 批准的 UI 决定：
1. 码无效时，注册码和重置码都显示「这个码无效或已失效」。
2. 员工端的日期一律按账本时区 Europe/London 显示。
3. 展示链接和注册码一样只显示一次，丢了就撤销，再新建一个。
4. 显示名重名时，在注册页、个人资料页和管理员编辑成员页的显示名输入框下显示「这个名字已经有人用了，换一个吧」。

#### v1.5 相关文案

以下文案由 UI 于 2026-12-13 定稿，对应契约 v1.5。

| 情况 | 文案或规则 |
|---|---|
| 报销类别选择 | 按这个顺序：`transport` 交通、`meals` 餐饮、`lodging` 住宿、`supplies` 办公用品、`other` 其他。选择框不预选；未选时，在框下面显示「请选类别。」 |
| 有凭证 | 显示「已附凭证（PDF，1.2 MB）」。格式名写 JPG、PNG、WebP、PDF。不到 1 MB 写整数 KB，例如「（PNG，240 KB）」；1 MB 及以上保留一位小数。1 KB = 1024 字节，1 MB = 1048576 字节。不到 1 KB 写「1 KB」，不写 0 KB；四舍五入到 1024 KB 时改写「1.0 MB」 |
| 没有凭证（`receipt` 为 `null`） | 显示「没有凭证」 |
| 时间晚于现在（`details.reason = 'after_now'`） | 「不能晚于现在。」，显示在对应时间框下面 |
| 下班时间不晚于上班时间（`details.reason = 'before_start'`） | 「下班时间要晚于上班时间。」，显示在对应时间框下面 |
| 跨天记录的时间 | 写「18:00 至次日 02:00」 |
| 与跨天记录重叠 | 「和 18:00–次日 02:00 那条记录重叠。」 |
| 管理员批准时与跨天记录重叠（23d） | 前面加「没批准：」，即「没批准：和 18:00–次日 02:00 那条记录重叠。」 |
| 17a 修改申请的改前改后对照 | 加一行「类别」，例如「餐饮 → 交通」；只在类别有改动时显示 |
| 管理员保存时没有改动（25a，`422 validation_failed {field:'body'}`） | 显示「没有改动。改一下再保存。」，放在保存按钮上面，不弹 toast。前端最好在提交前就比较一下，没有改动时「保存」直接置灰 |
| 总计选择超过 200 人（`422 validation_failed {field:'userIds'}`，超过 200 个 id） | 「最多选 200 人。」。选择框也会拦住第 201 个人，显示「已选 200/200」，其余选项置灰；前端不会发送超过 200 个 id |
| 总计选择里有不存在的员工（`422 validation_failed {field:'userIds'}`，未知 id） | 「有的员工已经不在了，刷新后重新选。」，另附「刷新」按钮 |
| 总计的 `userIds` 为空（`422 validation_failed {field:'userIds'}`，给了但去掉空白后为空） | 前端不会发送 `?userIds=`，没选人时不带这个参数。如果后端仍返回这个错误，显示通用文案「出了点问题，请稍后再试。」 |
| 管理员看到自己的报销或自己的修改申请（`403 self_approval_forbidden`） | 「批准」「驳回」两个按钮都不显示，原来按钮的位置只留一行灰字「不能批自己的，要另一位管理员来批。」。后端的 `403` 作为兜底保留；如果服务端仍返回 `403 self_approval_forbidden`，显示同一句，用平静的提示，不弹 toast |

上述三种 `userIds` 的提示都在列表上方显示为平静的提示，不弹 toast，当前的筛选选择保留。

#### M2 管理员页面文案

以下文案取自 `client/src/app/admin/copy.ts`（#36），由 UI 于 2026-12-13 定稿。

| 位置 | 文案 |
|---|---|
| 审批页（23a）说明（`reviewLede`） | 「成员发来的修改申请。批准后记录立刻改，并写进修改记录。」 |
| 审批列表为空（23a） | 「没有待处理的申请。」 |
| 操作为作废的修改申请（`voidOp`；#36 的页面里没有引用这个字符串） | 「作废这条」 |
| 作废的修改申请，改后一栏（`voidAfter`） | 「作废」 |
| 驳回时的确认按钮（23b）（`confirmReject`） | 「确认驳回」 |
| 批准时目标已被改过（23c），标题（`targetChangedTitle`） | 「这条记录在申请之后被改过，申请已经对不上了。」 |
| 批准时目标已被改过（23c），说明（`targetChangedBody`） | 「请刷新看最新内容，或者驳回这条申请，让成员重新申请。」 |
| 批准时与别的记录重叠（23d），说明（`overlapPending`） | 「这条申请还在待处理。可以驳回，让成员重新申请；或者先改那条冲突的记录。」 |
| 本人的名字后面（审批页 23a 和成员列表，`you`） | 「（你）」 |
| 驳回理由的标签（契约规定驳回理由必填，线框以契约为准） | 「驳回理由（必填）」 |
| 驳回时没写理由 | 「请写驳回理由。」 |
| 成员列表（24a 入口）说明 | 「点一个成员，看他的工时。」 |
| 成员列表里进入某成员的工时 | 「看工时」 |
| 成员工时页（24a）说明（`hoursLede`） | 「直接改会留下修改记录，只有管理员看得到。」 |
| 时间段切换（`thisWeek`） | 「本周」 |
| 时间段切换（`lastWeek`） | 「上周」 |
| 时间段切换（`thisMonth`） | 「本月」 |
| 进行中的工时记录 | 「进行中」 |
| 成员工时在所选时间段内没有记录 | 「这段时间没有记录。」 |
| 改工时页（25a/25b）返回链接（`backToHours`） | 「返回工时列表」 |
| 修改说明的标签（25a）（`reasonLabel`） | 「修改说明（必填）」 |
| 修改说明输入框下的提示（25a）（`reasonHint`） | 「会记进修改记录，成员看不到。」 |
| 改工时时没写修改说明（25a） | 「请写修改说明。」 |
| 保存按钮（25a）（`save`） | 「保存修改」 |
| 改工时保存成功（25a） | 「已保存，记进了修改记录。」 |
| 保存时记录刚被别人改过（25a，`409 version_conflict`）（`versionConflict`） | 「这条记录刚被别人改过，请刷新后再改。」 |
| 修改记录的时间说明（25a）（`auditTz`） | M2 是「时间按伦敦时间。」。M3 起跟随账本时区 `ledgerTimezone`，写成「时间按<城市>时间。」，例如「时间按上海时间。」，城市名用时区选项里的同一套中文城市名 |
| 修改记录为空（25a） | 「还没有修改记录。」 |

#### 修改记录的 action 中文名

`GET /api/admin/audit-log` 返回的 `action` 取值见契约 §5.6 v1.5 第 12 项（`AUDIT_ACTIONS`，v1.6 起 41 个，以后只增不改）。枚举在契约里，中文名只写在 SPEC，和报销类别的做法一样。中文名取自 `client/src/app/admin/auditActions.ts`（#36），由 UI 于 2026-12-13 定稿。

记录类：

| `action` | 中文名 |
|---|---|
| `time_entry.clock_in` | 上班打卡 |
| `time_entry.clock_out` | 下班打卡 |
| `time_entry.admin_created` | 管理员补录 |
| `time_entry.admin_edited` | 管理员修改 |
| `time_entry.voided` | 作废 |
| `reimbursement.submitted` | 提交报销 |
| `reimbursement.admin_edited` | 管理员修改报销 |
| `reimbursement.approved` | 批准报销 |
| `reimbursement.rejected` | 驳回报销 |
| `change_request.created` | 申请修改 |
| `change_request.withdrawn` | 撤回申请 |
| `change_request.approved` | 批准申请 |
| `change_request.rejected` | 驳回申请 |

账号安全类：

| `action` | 中文名 |
|---|---|
| `auth.login.success` | 登录 |
| `auth.login.failure` | 登录失败 |
| `auth.lockout` | 账号暂时锁定 |
| `auth.logout` | 退出登录 |
| `auth.logout_all` | 退出所有设备 |
| `auth.password_changed` | 修改密码 |
| `auth.mfa.success` | 两步验证通过 |
| `auth.mfa.failure` | 两步验证失败 |
| `mfa.totp.enrolled` | 绑定验证器 |
| `mfa.totp.removed` | 解绑验证器 |
| `mfa.passkey.added` | 添加通行密钥 |
| `mfa.passkey.removed` | 移除通行密钥 |
| `mfa.recovery.regenerated` | 重新生成恢复码 |
| `mfa.recovery.used` | 用了恢复码 |
| `mfa.reset_by_admin` | 管理员重置两步验证 |
| `regcode.created` | 生成邀请码 |
| `regcode.redeemed` | 用邀请码注册 |
| `regcode.failed` | 邀请码无效 |
| `regcode.revoked` | 作废邀请码 |
| `user.created` | 新建成员 |
| `user.display_name_changed` | 改名字 |
| `user.profile_updated` | 更新资料 |
| `user.role_changed` | 改角色 |
| `user.password_reset` | 重置密码 |
| `user.sessions_revoked` | 强制下线 |
| `user.disabled` | 停用成员 |
| `user.enabled` | 恢复成员 |

账本设置：

| `action` | 中文名 |
|---|---|
| `settings.ledger_timezone_changed` | 改账本时区 |

显示规则：

- 中文名放在修改记录每条的标题行，改前/改后的值放在标题行下面。
- `change_request.approved` 且 `meta.op = 'void'` 时，标题写「批准申请（作废这条）」；批准 `op: 'void'` 的申请不会另写 `time_entry.voided`。
- 25a 的记录时间线只显示 `time_entry.*` 和针对这条记录的 `change_request.*`。
- 不认识的 `action`（以后新增的）只显示改前/改后的值，不显示原始 `action` 字符串。


### 12.3 M3 管理员页面文案（成员管理、注册码、账本设置）

M3（账本时区设置和成员管理界面）还没有实现。以下文案来自 UI 的 M3 线框，由 UI 定稿、PM 于 2026-12-13 批准。屏号都带 M3 线框的前缀。角色标签用「员工」和「管理员」；泛指账本里的人仍叫「成员」。依赖契约 v1.7 的文案已在契约 v1.7（#40）合并后补上。

| 情况 | 文案或规则 | 屏 |
|---|---|---|
| 页面标题；「添加成员」按钮 | 「成员」；「添加成员」 | 20a |
| 筛选 | 「全部」「员工」「管理员」「已停用」 | 20a |
| 本人那一行，名字后面 | 「（你）」 | 20a |
| 已停用的成员 | 标签「已停用」，行淡一点 | 20a、20d、24b |
| 每一行右侧进入成员管理 | 「管理」 | 20a |
| 加入日期 | 「加入于 2026-11-08」（日期为示例数据） | 20a |
| 两步验证状态 | 「两步验证已开启」「没开两步验证」「两步验证待设置」（管理员还没绑） | 20a |
| 底部入口：注册码 | 「注册码」，下面一行「注册码和重置码：生成、查看、撤销。」 | 20a |
| 底部入口：账本设置 | 「账本设置」，下面一行「账本时区：伦敦」，只显示城市名，跟当前值走 | 20a |
| 页头 | 「登录邮箱 {邮箱}」、「加入于 …」、「看工时」，以及角色标签「员工」或「管理员」 | 20d |
| 资料 | 小标题「资料」；字段「显示名」；说明「在所有成员里不能重名，已停用的也算。」；按钮「保存」 | 20d |
| 显示名重名（`409 display_name_taken`） | 显示名框下「这个名字已经有人用了，换一个吧」，保留输入 | 20d-name-taken、21c |
| 显示名校验失败（`422 validation_failed {field:'displayName'}`） | 显示名框下「显示名要 1 到 60 个字。」 | 20d |
| 角色 | 小标题「角色」；员工：「升为管理员后，下次登录要先设好两步验证。」，按钮「设为管理员」；管理员：「管理员能看到所有成员的工时和修改记录。」，按钮「降为员工」 | 20d |
| 已停用成员的角色 | 「先恢复，再改角色。」，不显示改角色的按钮 | 20d-disabled |
| 最后一个管理员 | 「降为员工」「停用」灰掉，旁边小字「至少要留一个管理员」 | 20d-last-admin |
| `409 last_admin` 兜底 | 页面顶部平静提示「没有改成：至少要留一个管理员。」，附「刷新」，不弹 toast | 20b |
| 登录和安全：强制下线 | 「他会在所有设备上退出。」；按钮「强制下线」 | 20d |
| 登录和安全：两步验证 | 「已开启。重置后他要重新设置。」「没开。」「待设置。他下次登录要先设好。」；按钮「重置两步验证」；对方没开两步时按钮灰掉，旁边「他还没开两步验证。」 | 20d |
| 登录和安全：重置码 | 「他忘了密码时用。新码会让旧码作废。」；按钮「生成重置码」 | 20d |
| 账号状态 | 小标题「账号状态」；「停用后他不能登录，已有的记录都保留。」，按钮「停用」；已停用时「恢复后他可以重新登录。」，按钮「恢复」。恢复不弹确认 | 20d、20d-disabled |
| 已停用成员的重置码 | 不显示「生成重置码」，换成灰字「已停用的成员不能重置密码，先恢复。」 | 20d-disabled |
| 改显示名、改角色 | 保存显示名或改角色成功后，不显示成功提示 | 20d |
| 自己的账号 | 顶部平静提示「这是你自己的账号。」「降为员工、停用、重置两步验证、强制下线，都会让你被登出。」 | 20d-self |
| 成员不存在 | 「找不到这条内容，可能已被删除，或者你没有权限看。」，附返回「成员」 | 20d |
| 确认弹层通用 | 按钮「取消」加动作按钮。只有停用、强制下线、重置两步验证的动作按钮用危险色；设为管理员、降为员工、确认修改用主色 | 20e、29c |
| 停用 | 标题「停用 成员 B？」；正文「停用后他不能登录，他会在所有设备上退出。已有的记录都保留。」；按钮「停用」 | 20e-disable |
| 停用时有进行中的打卡 | 对方的 `hasOpenEntry` 为 `true` 时，加一条提示「他还有一段进行中的打卡，需要你手动处理。」，下面附链接「看工时」。停用不会自动关掉这段打卡 | 20e-disable |
| 重置两步验证 | 标题「重置 成员 B 的两步验证？」；「他现有的两步验证会清掉，他会在所有设备上退出。」；员工多一行「他可以之后在设置里再开。」，管理员换成「下次登录要先设好两步验证。」；按钮「重置两步验证」。对自己时多一行「你会被登出。」。重置会清掉对方的验证器、全部通行密钥和恢复码，并撤销对方的全部会话；员工重置后下次登录直接进入，管理员下次登录要先设好两步验证。对方本来没开两步时仍然成功，不写「管理员重置两步验证」这条修改记录；只有确实撤销了会话时才记「强制下线」 | 20e-mfa-reset |
| 停用自己 | 标题「停用你自己？」；「你会被登出。」「停用后你不能再登录，要由另一位管理员来恢复。」 | 20e-disable-self |
| 强制下线 | 标题「强制 成员 B 下线？」；「他会在所有设备上退出，要重新登录。记录不受影响。」；按钮「强制下线」。对自己时多一行「你会被登出。」 | 20e-signout |
| 设为管理员 | 标题「把 成员 B 设为管理员？」；「他会在所有设备上退出。」「下次登录要先设好两步验证。」「管理员能看到所有成员的工时和修改记录。」；按钮「设为管理员」 | 20e-role-promote |
| 降为员工 | 标题「把 成员 B 降为员工？」；「他会在所有设备上退出。」；按钮「降为员工」。降自己：只有一张确认弹层，点按钮算第一次确认，弹层里确认算第二次；标题「把自己降为员工？」；正文「你将不能再管理成员和账本设置。你会被登出。」；主按钮「降为员工」（主色），次按钮「取消」。确认后跳到 /login，显示「你已登出。」 | 20e |
| 生成重置码 | 标题「给 成员 B 生成重置码」；「他忘了密码时用。生成后，他现有的旧重置码会作废。」；有效期「24 小时」「48 小时」「72 小时」；按钮「取消」「生成重置码」 | 20c |
| 重置码已生成 | 标题「成员 B 的重置码」；「只显示这一次」；「关掉后看不到完整的码。现在复制，发给他。」；「重置码，一次性」；「他输入这个码，再设一个新密码。设好后他在所有设备上退出，要重新登录。」；按钮「复制重置码」「完成」 | 20c |
| 重置码的有效期 | 「12-14 16:40 前有效（伦敦时间）」（日期时间为示例数据）。M3 起括号里跟随账本时区，写成「（<城市>时间）」 | 20c |
| 生成注册码 | 标题「添加成员：生成注册码」；「加入后的角色」，选项「员工」「管理员」；「管理员注册后要先开两步验证。」；「成员姓名（可选）」，说明「对方注册时可以改。」；「有效期」，多一个「30 天」；「备注（可选，只有管理员看得到）」；按钮「取消」「生成注册码」 | 21a |
| 生成注册码的说明 | 「把注册码或邀请链接发给对方，对方自己设置邮箱和密码。」 | 21a |
| 注册码已生成 | 「只显示这一次」；「关掉后看不到完整的码。现在复制，或直接复制邀请链接。」；「注册码，员工，一次性」；「12-16 11:40 前有效（伦敦时间）」，M3 起括号里跟随账本时区，写成「（<城市>时间）」；按钮「复制注册码」「复制邀请链接」「完成」（日期时间为示例数据） | 21b |
| 复制反馈 | 复制成功时勾保留，按钮文字换成「已复制」，2 秒后恢复，旁边另放一个 `role="status"` 的读屏提示，读出『已复制』。复制失败时，按钮下面加一行小字「没复制成功，请手动选中上面的码复制。」 | 20c、21b |
| 邀请链接的格式 | 邀请链接的码放在 `#` 片段里，前端读完后用 `history.replaceState` 清掉（PM 2026-12-13 定） | 21a、21b |
| 注册码页 | 说明「一次性。用过、过期或撤销后立刻失效。」；按钮「生成注册码」；标签「注册码」「重置码」；状态筛选「全部」「可用」「已用」「已过期」「已撤销」；可用的码有「撤销」 | 22a、22b |
| 撤销失败（`409 code_not_active`） | 行内平静提示「这个码已经用过或失效，不能撤销。」 | 22a、22b |
| 重置码标签页 | 副标题「重置码在成员的管理页生成。同一个成员同时只有一个有效的重置码。」；行标题「成员 B 的重置码」 | 22b |
| 码行标题 | 注册码没有预设姓名时，行标题写「注册码」 | 22a |
| 重置码行标题 | 找不到成员名字时，行标题写「重置码」，不写「 的重置码」 | 22b |
| 页面 | 标题「账本设置」；副标题「整本账共用一个时区，所有的天、周汇总都按它算。」；标签「仅管理员可改」；卡片「账本时区」；字段「时区」；「这个时区现在是 12-14 00:20。」（时间为示例数据）；按钮「保存」，没改动时灰掉 | 29a |
| 时区选项 | 第一行是城市和偏移两个分开的元素，中间不加分隔符，例如「伦敦」「UTC+0」；第二行是灰色小字 IANA 名，例如「Europe/London」。`Europe/London` 固定排第一，标「默认」。显示时用现行城市名（`Europe/Kiev` 显示「基辅」，`Asia/Calcutta` 显示「加尔各答」），存的值不变。灰色小字的 IANA 名也只在显示时换成现行拼法（例如 `Europe/Kiev` 显示 `Europe/Kyiv`，`Asia/Calcutta` 显示 `Asia/Kolkata`，另有 Saigon 换成 Ho_Chi_Minh、Rangoon 换成 Yangon、Katmandu 换成 Kathmandu）；服务器存的是 ICU 的规范名，保存时照发存下来的值。偏移是当前偏移，夏令时按当天算。选项只来自 `GET /api/admin/settings/timezones` | 29a、29f、29g |
| 选账本时区 | 弹层标题「选账本时区」；搜索框占位「输入城市名搜索」，可以按城市名搜索 | 29f、29g |
| 选了新时区 | 多出「换一下会怎样」：一个改前改后的例子，在浏览器里现算，不显示受影响的记录条数；例子里的数字标「示例数据」 | 29b |
| 确认改账本时区 | 标题「改成 <城市>？」（例如「改成 上海？」），标题下面一行灰色小字写 IANA 名（例如 `Asia/Shanghai`），跟时区选项同一个写法；正文「会按新时区重新计算所有历史汇总，已经分享出去的展示页也会跟着变。」；按钮「取消」「确认修改」 | 29c |
| 时区无效（`422 validation_failed {field:'ledgerTimezone'}`） | 时区框下「找不到这个时区。」，所选值保留 | 29d |
| 已保存 | 平静提示「已保存。账本时区现在是 上海，Asia/Shanghai。」，以服务器返回的名字为准 | 29e |
| 最近的修改 | 标题「最近的修改」，标签「仅管理员可见」。`settings.ledger_timezone_changed` 一行：标题「改账本时区」，主行写旧城市 → 新城市，例如「伦敦 → 上海」；下面一行灰色小字写 IANA 名，用现行拼法，例如 `Europe/London → Asia/Shanghai`。这一行出现在账本设置页的「最近的修改」和全局修改记录里，不出现在 25a | 29e |
| 「会影响什么」 | 「每一天从几点算起」：「按这个时区的 0 点分天，周和月跟着变。」；「跨午夜的班次」：「在这个时区的 0 点拆成两天，总时长不变。」；「总计、按天明细、展示页」：「全都按这个时区重新算。」；「不变的」：「每条记录的上班、下班时刻不变。」 | 29a–29e |
| 已停用成员的工时里有进行中的打卡 | 顶部提示「他还有一段进行中的打卡，需要你手动处理。」；「停用不会自动关掉它。点「编辑」补上下班时间。」；进行中那一行的下班位置写「还没下班」 | 24b |
| 写死的「伦敦时间」 | M3 起跟随账本时区 `ledgerTimezone` 的城市名，写成「时间按<城市>时间。」，例如「时间按上海时间。」；同样替换的有「跨过午夜，按伦敦时间拆到两天。」和展示页页头「按伦敦时间」 | 25a、展示页 |
| 注册第 2 步的时区说明（02a） | 「只影响你自己看到的时间，记工时一律按账本时区。」 | 02a |
| 自己被登出后 | 停用自己、降自己、对自己重置两步验证或强制下线之后，直接跳到登录页，显示平静提示「你已登出。」，不显示「登录已过期，请重新登录。」 | 登录页 |

「不能晚于现在。」与上表 v1.4 的同一条文案一致，v1.5 只是让前端可以按 `details.reason` 区分这两种错误。

## 13. 里程碑

M0 规格和契约冻住 → M1 账号、注册码、引导 → M2 打卡、报销、修改申请（含审批和管理员改工时） → M3 账本设置与成员管理 → M4 展示页 → M5 部署（需 Panda 批）。部署说明见 [docs/DEPLOY.md](DEPLOY.md)。

v1.4 的范围（契约 §10）：
- M2：契约 §5.3、§5.4、§5.5 全部（含批准和驳回）、§5.6 的工时和报销管理员接口、`GET /api/admin/audit-log`、§6.3 总计（`/api/me/totals`、`/api/admin/totals`）。
- M3：账本时区设置（`GET/PATCH /api/admin/settings`）和成员管理的管理员界面（接口 §5.2 已在 M1 实现）。
- M4：展示页；总计复用 M2 的 §6.3 函数。
