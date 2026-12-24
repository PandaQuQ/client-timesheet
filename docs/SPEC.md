# 给甲方看的工时账本 SPEC

仓库：`PandaQuQ/client-timesheet`（private）。

状态：本版同步到后端契约 v2.3（工时加班标记，契约文档 sha256 前 12 位 `f863e32ccd50`）；此前 v2.2（#130，契约文档 sha256 前 12 位 `ad30b1e8dae3`）；此前 v2.1（#107，契约文档 sha256 前 12 位 `d53de8163ac2`）；此前 v1.15：#84，已合入 main `f2911ac`，契约文档 sha256 前 12 位 `611e816b5e32`；此前 v1.13：#72，已合入 main `b905125`，契约文档 sha256 前 12 位 `42ade3988dc0`；此前 v1.12：#69，已合入 main `76f9a02`，契约文档 sha256 前 12 位 `72a3b7f5897f`；此前 v1.11：#68，已合入 main `6d9574b`，契约文档 sha256 前 12 位 `cc1707e47f07`；此前 v1.10：#61，已合入 main `888d1ec`，契约文档 sha256 前 12 位 `b7c587ebf9e9`；此前 v1.9：#56，已合入 main `7f55474`，契约文档 sha256 前 12 位 `d170ddf76136`；此前 v1.8：#47，已合入 main `400c9ca`，契约文档 sha256 前 12 位 `0b911956422d`；此前 v1.7：#40，已合入 main `7170267`，契约文档 sha256 前 12 位 `16b9ab147d0b`；此前 v1.6：#39，已合入 main `bc0e42e`，契约文档 sha256 前 12 位 `8266104edbc6`；此前 v1.5：#28，已合入 main `8c37d80`；#31，已合入 main `0a74689`；#37，已合入 main `47f537e`；契约文档 sha256 前 12 位 `1cb9ca05883c`，见 [docs/contract.md](contract.md)），此前同步到 v1.4（#23，已合入 main `506d307`，契约文档 sha256 前 12 位 `096b4e79a876`）以及 v1.2、v1.3；并合入 UI 线框（见 §12）。契约 §11 各项经 PM 审阅同意；原 3 个待定项按默认冻住；此前 SPEC 与契约的差异已由 PM 逐条定案。字段级细节以 `docs/contract.md` 为准。

## 1. 范围

多用户工时账本。员工打卡、提交报销；管理员管理成员、审阅和修改工时；管理员可生成匿名可访问的只读展示页给甲方看。

已定（Panda，2026-12-13）：
- 展示页只显示时长，不显示任何金额；报销不上展示页。
- 「用户管理」指账号、角色、一次性注册码与注册引导。

默认（PM，Panda 可随时改）：新仓库，线上 Worklog 不动，打卡页可参考复用 `PandaQuQ/worklog` 的代码（来源写进提交说明，不复用算钱逻辑）；手机优先，电脑可用；沿用工时账本视觉风格；展示页默认用独立子域名，应用按路径 `/s/*` 识别展示页，不依赖主机名，两个主机名指向同一个服务；不改现有隧道的登录规则（Cloudflare 侧由 Panda 手动操作）。

其他已定：
- v1 不存时薪，没有 rates 表；展示页永远不含金额（PM，2026-12-13）。
- 报销可上传收据：jpeg/png/webp/heic/heif/avif/gif/bmp/pdf（v2.4 扩展，禁 SVG），单个最大 50 MiB（2026-12-21 由 5 MiB 扩容），存本地磁盘。
- 打卡记录提交（clock-out）后不能改，只能走修改申请或由管理员直接改（PM，2026-12-13）。
- v1.10（PM，2026-12-18）：员工或管理员可以自助撤销自己进行中的打卡，或下班后 15 分钟内、且没有待处理修改申请的已提交记录；超过 15 分钟仍走修改申请。管理员可以使用员工端的「我的记录」和「我的报销」，也可以提交报销。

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
| 打卡记录 | 看、改、代建、作废任何人的（含自己的）；给自己打卡；自助撤销自己进行中的或下班 15 分钟内的记录（v1.10） | 打卡、看自己的；提交后不能改；自助撤销自己进行中的或下班 15 分钟内的记录（v1.10） | 只看链接选定成员和时间段的时长 |
| 报销 | 看、改、审批；提交自己的报销（v1.10）；不能批准或驳回自己的报销 | 提交、看自己的及状态；提交后不能改 | 无 |
| 修改申请 | 看、批准、驳回；不能发起（直接改，写审计）；不能批准或驳回自己的（v1.5） | 对自己的记录发起、看状态、撤回未处理的 | 无 |
| 修改记录（审计日志） | 看 | 无 | 无 |
| 汇总 | 任意成员 | 只看自己 | 只看链接选定范围 |
| 账本时区 | 改 | 无 | 无 |
| 展示页 | 创建（选成员和时间段）、看列表、改标题和过期、撤销、删除（v2.2） | 无 | 只读：每人一个标签页 + 总计页 |

### 3.1 规则

1. 最后一个管理员不能被停用或降级，接口直接拒绝：`409 last_admin`。停用或降级自己也算在内。
2. 员工可撤回尚未处理的修改申请；已批准或驳回的不能撤回。
3. 管理员每次修改工时都留修改记录（改了什么、谁改、何时改），仅管理员可见，不上展示页。
4. 注册码一次性：用后作废，带过期时间，可撤销，库里只存哈希。
5. 展示链接不可猜，可撤销、可设过期；内容固定为创建时选定的成员和时间段。展示链接和注册码一样只显示一次，丢了就撤销旧的，再新建一个。**v1.12 起**：管理员可以随时查看 v1.12 之后新建的展示页链接（见 §8.4）。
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
- **删除（v2.2）**：管理员可以删除有效、已过期和已撤销的展示页，接口是 `DELETE /api/share-pages/:id`，成功返回 `204`。删除后展示页从列表中移除，不能恢复，原来的链接立即打不开。删除写审计 `share.deleted`。撤销保留，撤销后的展示页仍留在列表里。
- **链接**：token 256 位随机，明文和完整链接只在创建响应里出现一次；列表不返回 token。链接和注册码一样只显示一次，丢了就撤销，再新建一个（PM 批准的 UI 决定）。**v1.12 起**：列表返回 `shareUrl`，管理员随时可以查看 v1.12 之后新建的链接；之前建的链接显示「历史链接未留存原文，如需查看可新建」（见 §8.4）。
- **响应头与防泄露**：`/s/*` 页面的 HTML 和展示页 JSON 都带 `Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`、`Cache-Control: no-store`（token 在页面自己的 URL 里）；全站其他页面默认 `Referrer-Policy: strict-origin-when-cross-origin`。不加载第三方资源；按 IP 对连续 404 限频。
- **域名**：默认用独立子域名，由 Panda 在 Cloudflare 手动配置。
- **访问记录**：单次访问不写审计，只累计访问次数和最近访问时间，供管理员查看甲方是否打开过。

## 6. 时间规则

- 按天归属由后端计算，使用账本统一时区（默认 Europe/London）。接口直接返回按天汇总好的数据，前端不按访客浏览器时区切分。员工端的日期和时间也一律按 Europe/London 显示，不按设备时区（PM 批准的 UI 决定）。
- 跨午夜的打卡拆到两天分别计入；记录本身仍是一条。
- 打卡时间由服务器决定，客户端不能传打卡时刻（**v1.12 起**可以自选时间，见 §8.4）；秒截断到分钟，时长为整数分钟，拆天后各天分钟数之和等于总分钟数。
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
- 当日直改与修改附件（v2.6）：普通成员对**本人当日**（按 `ledgerTimezone` 默认 `Europe/London` 匹配 `workDate`、未作废、项目未归档、无 pending 申请）工作记录可直接调用 `PATCH /api/time-entries/:id` 免审批生效（无需理由，强制写 `time_entry.self_edited` 审计与修改记录）；历史日期仍走 `POST /api/change-requests`（否则 `409 direct_edit_not_allowed`）。当日直改、修改申请与管理员直接修改均支持 `attachmentFileIds`（最多 10 份图片或 PDF，单文件 ≤ 50 MiB），修改记录与附件可通过 `GET /api/time-entries/:id/revisions`、`GET /api/reimbursements/:id/revisions` 与 `GET /api/files/:id` 查看下载。
- 报销的 `proposedDiff`（v1.5 / v2.5）：白名单为 `amountMinor, currency, expenseDate, description, receiptFileId, receiptFileIds, category`（v2.5 新增 `receiptFileIds?: Id[]`，最多 10 个，与旧 `receiptFileId` 兼容且优先级更高）。`category` 的规则同创建：必须在枚举内，不能为 `null`，否则 `422 validation_failed {field:'category'}`。管理员直接修改报销（`PATCH /api/admin/reimbursements/:id`）用同一份白名单，也可以改 `category`。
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
- 收据（v1.4）：`POST /api/files` 使用 `multipart/form-data`，恰好一个名为 `file` 的文件 part，没有其他 part；缺少或多出 part 返回 `422 validation_failed {field:'file'}`。单个文件最大 50 MiB（52,428,800 字节；v2.4 由 5 MiB 扩容），超过返回 `413 file_too_large`。类型按文件内容（魔数 / ISO-BMFF `ftyp`）判断，不信客户端的 `Content-Type` 和文件名，允许 jpeg、png、webp、heic、heif、avif、gif、bmp、pdf（PDF 按 ISO 32000 在前 1024 字节内扫 `%PDF-<数字>` 并拒绝 `<` 开头 HTML/XML/SVG polyglot；禁 SVG），其他返回 `415 unsupported_file_type`。存储的文件名绝不使用客户端提供的名字。下载文件名固定为 `receipt-<id>.<ext>`。`receiptFileId` 必须是报销所有者自己上传的文件，否则 `422 validation_failed {field:'receiptFileId'}`。`expenseDate` 必须是真实存在的日历日期，允许未来日期。上传被提前中止时（`413 file_too_large`，或上传的 `422 validation_failed {field:'file'}`），响应带 `Connection: close`；服务不再读取剩余的请求体，完整发出 JSON 错误后先半关闭连接，约 2 秒后销毁连接（#34）。
- 报销类别和收据元数据（v1.5）：`POST /api/reimbursements` 必填 `category: 'transport' | 'meals' | 'lodging' | 'supplies' | 'other'`，缺失或不在枚举内返回 `422 validation_failed {field:'category'}`。所有返回报销的接口都带 `category`（不为空）和 `receipt: {mime, sizeBytes} | null`。`receipt` 是所附收据文件的类型和大小：`receiptFileId` 为 `null` 时 `receipt` 为 `null`；`mime` 是 `image/jpeg`、`image/png`、`image/webp`、`image/heic`、`image/heif`、`image/avif`、`image/gif`、`image/bmp`、`application/pdf` 之一；`sizeBytes` 是字节数。客户端提供的文件名仍然不存储、不返回。
- 幂等键（v1.4）：`Idempotency-Key` 为 1–128 个字符，只含 `[A-Za-z0-9_-]`，UUID 满足要求；缺失或格式不符都返回 `400 idempotency_key_required`。
- 管理员直接修改不经申请，必须填原因，写审计；若该记录上有 pending 申请，申请不会自动处理，之后批准会因 `target_changed` 失败。
- 空的管理员修改（v1.5）：`PATCH /api/admin/time-entries/:id` 和 `PATCH /api/admin/reimbursements/:id` 的请求体里如果没有任何可改字段（工时：`startedAt`、`endedAt`、`project`、`note`；报销：§5.5 白名单里的字段），只有 `reason`（以及工时的 `expectedVersion`），返回 `422 validation_failed {field:'body'}`。与 §5.5 修改申请的规则（diff 必须至少改动一个值）一致：如果带上来的可改字段与当前值比较后都没变，也算空 PATCH，返回同样的 `422 validation_failed {field:'body'}`，目标不变，不写审计行。如果至少有一个字段的值真的变了，只更新真正变了的字段，审计的 before/after 也只记录这些字段。审计也记派生字段（`durationMinutes`、`status`），但只在其值真的变了时才记；例如时间改了但时长没变，就不记 `durationMinutes`。这属于契约「只记录真正变了的字段」的范围。例：给进行中（open）的记录补上 `endedAt`，审计记 `endedAt`、`status`（open→closed）和 `durationMinutes`；只改 `note`，审计只记 `note`。
- 总计的 `userIds`（v1.5）：`GET /api/admin/totals` 的 `userIds` 里有不存在的用户 id 时，返回 `422 validation_failed {field:'userIds'}`；省略 `userIds` 表示统计全部用户。
- 总计 `userIds` 的上限（v1.5，#31）：`GET /api/admin/totals` 的 `userIds` 最多 200 个 id（按逗号拆分、去掉空白并去重后计数）；超过 200 个返回 `422 validation_failed`，`details.field = 'userIds'`。给了 `userIds` 但去掉空白后为空（例如 `?userIds=`）时，也返回同样的 `422 validation_failed`，`details.field = 'userIds'`。
- 修改申请的审计归属（v1.5）：修改申请的审计行（`change_request.created/withdrawn/approved/rejected`）挂在目标记录上：`target_kind` 和 `target_id` 是那条工时记录或报销，不是修改申请本身；修改申请的 id 写在 `meta.change_request_id` 里。这样按 `targetKind`/`targetId` 查审计日志时，一条记录的历史（包括针对它的修改申请）是完整的（契约 §1.10）。

- `action` 的取值和 `targetKind` 见契约 §5.6 v1.5 第 12 项；中文名见 §12.2。

### 8.1 v1.10：自助撤销打卡与管理员的个人入口

契约 v1.10（PM 2026-12-18 定）。字段级细节以 `docs/contract.md` 为准。

- **自助撤销打卡**：新增 `POST /api/time-entries/:id/self-void`，请求体 `{expectedVersion}`。员工或管理员可以一键把自己的工时记录置为 `void`（不物理删除）：进行中（`open`）的记录没有时间限制；已提交（`closed`）的记录，须在下班（`endedAt`）后 15 分钟内，正好 15 分钟算在内。两种情况都要求这条记录上没有待处理的修改申请。
- 超过 15 分钟返回 `409 void_window_expired`，仍走修改申请；有待处理的修改申请返回 `409 change_request_pending`；版本不符返回 `409 version_conflict`；别人的记录返回 `404 not_found`；已经是 `void` 的记录返回 `422 validation_failed {field:'status'}`。
- 自助撤销写审计 `time_entry.self_voided`（`targetKind` 为 `time_entry`）。管理员作废任何人的记录仍用现有的 `POST /api/admin/time-entries/:id/void`。
- **管理员的个人入口**：管理员可以使用 `#/records` 和 `#/reimbursements`，也可以提交报销。后端接口本来就允许，不用改。管理员提交的报销归管理员自己，不能批准或驳回自己的报销（`403 self_approval_forbidden`）。管理员看、改自己的工时记录仍可直接修改或作废；管理员仍然不能发起修改申请。

### 8.2 v1.11：个人偏好（登录状态超时时长与界面语言）

契约 v1.11（PM 2026-12-18 定）。字段级细节以 `docs/contract.md` 为准。

- **按用户保存**：每个用户（员工和管理员）各自设置自己的登录状态超时时长和界面语言。入口在个人账号页，和修改显示名、改密码、两步验证放在一起，员工和管理员都能进；不放仅管理员可见的「账本设置」（`#/settings`）。
- **登录状态超时时长**：只有一个设置项 `sessionTimeoutHours`，可以自选，范围是整数 `1..720` 小时（1 小时到 30 天），也可以恢复默认（`null`）。界面提供快捷档 4 小时、12 小时、24 小时、7 天、30 天，也可以自定义。
  - 设为 `h` 小时时，空闲时长为 `h` 小时，绝对时长为 `min(720, max(h, 168))` 小时（至少 7 天，最多 30 天）。
  - 默认时与现在相同：管理员空闲 12 小时、绝对 7 天；员工空闲 7 天、绝对 30 天。
  - 两步验证未完成的会话仍是 10 分钟过期。
  - 员工和管理员用同一个范围，改角色后已保存的时长仍然有效。
  - 灰字说明：「新登录立即生效；已登录会话在下次操作时按新时长校验。」保存时不会把任何人踢下线。
- **界面语言**：`自动` / `简体中文` / `繁體中文` / `English` / `हिन्दी`，对应 `auto` / `zh-CN` / `zh-HK` / `en-GB` / `hi`，默认 `自动`。选项固定用母语原名显示。保存在服务器上。
- **接口**：`GET /api/me` 返回 `preferences:{sessionTimeoutHours, locale}`；`PATCH /api/me/preferences` 修改自己的偏好。改了超时写审计 `user.session_timeout_changed`（「修改登录超时」），改了语言写 `user.locale_changed`（「切换界面语言」）。
- **数据库**：迁移 v4 在 `users` 上加 `session_timeout_hours` 和 `locale` 两列，v1.12 不再改表结构。

### 8.3 v1.14：四语界面

v1.14 做全站四语：`zh-CN`（简体中文）、`zh-HK`（香港繁體職場用語，不用台灣用語）、`en-GB`（英式英语）、`hi`（自然的印地语）。四种语言的文案都要符合各自语言环境，不用机器翻译。

- 已登录用户选了具体语言时，以服务器保存的语言为准。
- 选「自动」、或在未登录页（`/login`、`/register`、`/redeem`）和展示页 `/s/<token>`，按浏览器语言匹配：`zh-HK`、`zh-MO`、`zh-TW`、`zh-Hant` 用 `zh-HK`；其他中文用 `zh-CN`；英语用 `en-GB`；印地语用 `hi`；都不匹配时用 `zh-CN`。
- 未登录页和展示页提供快捷语言切换。

### 8.4 v1.12：自选打卡时间、照片凭证与展示页升级

契约 v1.12（PM 2026-12-18 定）。字段级细节以 `docs/contract.md` 为准。

- **自选打卡时间**：打卡页保留默认的一键「按当前时间打卡」。上班、下班也可以自选时间（接口的可选字段 `at`），还可以直接手动补录一段过去的工时（`POST /api/time-entries/manual`：日期、开始时间、结束时间、备注，可选照片）。手动补录直接写入记录，不需要审批。
- **防乱账规则**：不能选未来时间；结束必须晚于开始，单段不超过 24 小时，允许跨天（例如夜班）；只能回溯 30 天，更早的由管理员修改；不能与本人已有的有效记录重叠（`409 entry_overlap`）。审计日志同时记录所选时间和实际提交时间。手动补录的记录 `source` 为 `manual`，审计动作为 `time_entry.manual_created`（「手动补录工时」）。
- **可选照片凭证**：上班打卡、下班打卡和手动补录都可以选传 1–3 张照片（手机可直接拍照或从相册选），不传也不影响一键打卡。上传复用报销收据的 `POST /api/files`，接受 JPEG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP（禁 SVG），单个不超过 50 MiB（v2.4 扩容）。照片只有记录本人和管理员能看。记录提交后不能再通过打卡接口增删照片。
- **展示页链接随时可查**：v1.12 之后新建的展示页，管理员在列表和编辑弹层里随时可以查看、复制链接和打开预览。链接的 token 加密保存，不明文落库。v1.12 之前建的展示页没有保存 token，显示「历史链接未留存原文，如需查看可新建」。原来「链接只在创建时显示一次」的规则从 v1.12 起不再适用。
- **展示页可选展示打卡照片**：管理员新建或编辑展示页时可以勾选「展示打卡照片凭证」（`showPhotos`），默认关闭。开启后，展示页的记录上显示照片缩略图，点开看大图；照片通过展示页专用的 `GET /api/share/:token/photos/:photoId` 读取，链接撤销或过期后立即打不开。展示页仍然不显示任何金额和邮箱。

### 8.5 v1.13：分项目

契约 v1.13（PM 2026-12-18 定）。字段级细节以 `docs/contract.md` 为准。

- **项目管理**：管理员可以新建、编辑、归档和恢复项目，并把项目派遣给成员（也可以派遣给管理员自己）。项目名在全部项目里唯一，已归档的也算；项目不删除，只归档。入口按 UI 线框放在「成员」底部入口组。
- **成员只能用被派遣的项目**：成员（包括管理员给自己打卡时）打卡和手动补录时，只能选择派遣给自己、且未归档的项目。没有被派遣任何项目时不能打卡。
- **默认上次的项目**：打卡时默认选中本人最近一条未作废记录所用的项目；如果那个项目已归档或已取消派遣，就选第一个可用项目。
- **工时查看**：记录页、汇总和成员工时页可以按项目筛选。成员只能按派遣给自己的项目筛选；不筛选时仍能看到自己的全部历史记录，包括 v1.13 之前没有项目的记录。
- **历史兼容**：v1.13 之前的记录没有项目（`project_id` 为空），数据不丢；管理员可以事后给它们补上项目。
- **展示页按项目筛选**：管理员新建或编辑展示页时可以选择项目；不选表示不按项目筛选。选了项目后，展示页只统计属于这些项目的记录，页头标明项目名。展示页仍然不显示任何金额和邮箱。
- **数据库**：迁移 v6 新增 `projects`、`project_members`、`share_page_projects`，`time_entries` 加可空的 `project_id`。

### 8.6 v1.15：过期码的重新生成与删除、账号删除与联动

契约 v1.15（PM 2026-12-19 定）。字段级细节以 `docs/contract.md` 为准。

- **账号删除是软删除**：管理员可以删除成员账号。删除后账号状态变为「已删除」，记录删除时间；该账号立即退出所有设备，发给他的未用重置码作废。账号行不物理删除，历史工时、报销、展示页和审计日志都保留，继续显示他的名字。
- **已删除账号的限制**：不能登录，不能重新启用，不能修改资料或角色，不能给他发重置码。已停用的账号也不能发重置码，要先恢复。
- **释放邮箱和显示名**：已删除账号原来的邮箱可以重新注册，新账号是新的成员；他原来的显示名也可以再被使用。已停用的账号仍然占用邮箱和显示名。
- **不能删除自己**，也不能删除最后一个管理员。已经删除的账号再删一次会提示账号已删除。
- **成员列表**：筛选增加「已删除」，默认列表不显示已删除成员。已停用成员可以直接「重新启用」或「删除账号」；已删除成员只读，可以「查看工时」。
- **过期或已撤销的码**：注册码和重置码过期或撤销后，可以「重新生成」，也可以「删除」。删除只把这一行从列表移除，审计日志仍然保留。可用的码要先撤销才能删除；已用的码保留，不能删除。
- **重新生成**：沿用原来的角色、备注或目标成员，生成一枚新码，只显示一次；原来的记录不会自动删除。重置码的目标成员已停用或已删除时不能重新生成。
- **码与账号状态联动**：码列表显示关联账号当前是正常、已停用还是已删除。关联账号已停用时标「账号已停用」，可以去成员页或启用账号；已删除时标「账号已删除」。已用的注册码即使关联账号已删除，也只给「重新生成」，不给「删除」。
- **数据库**：迁移 v7 给 `users` 增加状态 `deleted` 和 `deleted_at`，邮箱和显示名的唯一约束改为只在未删除的账号之间生效。


### 8.7 v2.1 乌尔都语（`ur` + RTL）、成员职位与充电 / 加油报销

- **五语与 RTL**：界面语言新增乌尔都语（`ur`，原生名 `اردو`）；切到 `ur` 时文档根元素切为 `dir="rtl"`，全站采用 CSS 逻辑属性与箭头镜像，时间段、日期、金额、注册码、邮箱与 `/s/` 链接保持 `dir="ltr"` 防倒序，行高 `1.65`，优先 `Noto Naskh Arabic` / `Noto Sans Arabic`，时长单位为 `گھنٹے`（时）/ `منٹ`（分）。
- **自定义成员职位**：管理员可新建、编辑、归档与恢复职位，并在成员列表与注册码签发时指派职位；系统预置 3 条五语职位，其中仅「司机 / 安全员」（`driver_safety`）默认开启 `allowChargingFuel`：
  - `司机 / 安全员`（zh-CN）｜`司機 / 安全員`（zh-HK）｜`Driver / Safety Operator`（en-GB）｜`ड्राइवर / सेफ़्टी ऑपरेटर`（hi）｜`ڈرائیور / سیفٹی آپریٹر`（ur）
  - `测试工程师`（zh-CN）｜`測試工程師`（zh-HK）｜`Test Engineer`（en-GB）｜`टेस्ट इंजीनियर`（hi）｜`ٹیسٹ انجینئر`（ur）
  - `前方应用工程师`（zh-CN）｜`現場應用工程師`（zh-HK）｜`Field Application Engineer`（en-GB）｜`फ़ील्ड एप्लिकेशन इंजीनियर`（hi）｜`فیلڈ ایپلیکیشن انجینئر`（ur）
- **充电 / 加油报销（必传凭证，v2.5 起支持图片 + PDF）**：报销类别拆分为 `charging`（`充电` / `充電` / `EV Charging` / `चार्जिंग` / `ای وی چارجنگ`）与 `fuel`（`加油` / `入油` / `Fuel` / `ईंधन` / `ایندھن`），仅所属职位 `allowChargingFuel = true` 的成员可选；创建及修改时前后端强制至少上传 1 张凭证（1–10 张，允许全部 8 种图片格式与 PDF，拒绝空凭证）。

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
- **v1.11**：每个用户可以在个人账号页自选自己的登录状态超时时长，见 §8.2。上表是没有设置（默认）时的值。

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
| 409 | `void_window_expired` | 自助撤销时，已提交的记录下班已超过 15 分钟（v1.10）；仍走修改申请 |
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

线框：M3 的 27 屏在 `docs/wireframes/m3/`（#46），M4 的 18 屏在 `docs/wireframes/m4/`（#55），v1.10 的 9 屏在 `docs/wireframes/v110/`（#60），UKSEV 视觉稿在 `docs/wireframes/uksev-theme/`（#62），v1.11 的 4 屏在 `docs/wireframes/v111/`（#67），v1.12 的 6 屏在 `docs/wireframes/v112/`（#71），v1.13 的 6 屏在 `docs/wireframes/v113/`（#76），PWA 图标与安装引导在 `docs/wireframes/pwa/`（#73），v1.15 的 4 屏在 `docs/wireframes/v115/`（#83），每屏有浅色、深色 × 手机、桌面四种图。M1、M2 的线框还没有放进仓库。以下各屏需要单独说明：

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
3. 展示链接和注册码一样只显示一次，丢了就撤销，再新建一个。（**v1.12 起**改为管理员随时可以查看 v1.12 之后新建的链接，见 §8.4。）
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

M3（账本时区设置和成员管理界面）已实现并上线。以下文案来自 UI 的 M3 线框，由 UI 定稿、PM 于 2026-12-13 批准。屏号都带 M3 线框的前缀。角色标签用「员工」和「管理员」；泛指账本里的人仍叫「成员」。依赖契约 v1.7 的文案已在契约 v1.7（#40）合并后补上。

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

### 12.4 M4 展示页文案（展示页与展示页管理）

以下文案来自 UI 的 M4 线框（`docs/wireframes/m4/`，#55）。SPEC 原来没写死、由 UI 补的文案（线框 README 的缺口清单 1–16），由 PM 于 2026-12-13 批准。界面上的对象统一叫「展示页」；「链接」只指那条网址本身，例如「复制链接」。展示页路径是 `/s/<token>`。展示页只显示时长，不显示金额和邮箱。日期、时间和成员名都是示例数据；写「伦敦时间」的地方跟随账本时区的城市名（见 §12.3「写死的「伦敦时间」」）。

| 情况 | 文案或规则 | 屏 |
|---|---|---|
| 页头 | 展示页标题；下面一行依次是日期区间「12-07 至 12-13」、「按伦敦时间」、「数据截至 12-13 11:00」。「数据截至」的值取 `page.generatedAt`，按账本时区 | 30a、30b、31a、32a、32b |
| 标签条 | 第一项「总计」，后面每个成员一项，写显示名 | 30a、30b、31a、32a、32b |
| 总计标签 | 卡片「每人合计」「按天明细」，以及「全员总计」一行。按天明细的表头是「日期」、各成员显示名、「合计」；桌面表格里没工时的格子写「—」 | 30a、30b |
| 成员较多 | 标签条横向滚动；桌面是 11 列的按天明细表 | 30b |
| 成员标签 | 「合计」；每天列出时段，24 小时制，例如「09:00 至 17:00」 | 31a |
| 跨午夜 | 跨午夜写「22:00 至次日 00:00」；前一天那一段旁边标「接下一天」，后一天那一段标「接上一天」。整页说明「跨过午夜，按伦敦时间拆到两天。」 | 31a |
| 这段时间谁都没有记录 | 「这段时间还没有工时记录」，副句「有了记录，这里会出现合计和每天的明细。」 | 32a |
| 单个成员没有记录 | 「这段时间没有记录」 | 32b |
| 链接无效或已撤销（404） | 标题「链接无效或已撤销」，副句「请向发给你链接的人确认，或请他重新发一个。」未知、已撤销、已过期是同一页，不说明是哪一种 | 33a |
| 限频（429） | 标题「尝试太频繁，请 10 分钟后再试。」，分钟数由 `details.retryAfterSeconds` 算出；拿不到秒数时写「尝试太频繁，请稍后再试。」。副句「时间到了，刷新这个页面就行。」 | 33b |
| 展示页没有导航 | 展示页没有应用导航，也没有登录入口；错误都是页面里平静的提示，不弹 toast | 30–33 |
| 底部入口：展示页 | 「展示页」，下面一行「给甲方看的只读链接：新建、查看、撤销。」成员页仍是三项导航（打卡、成员、审批） | 20a |
| 列表页 | 返回「成员」；标题「展示页」；按钮「新建展示页」；说明「链接只在新建时显示一次，丢了就撤销，再新建一个。」；筛选「全部」「有效」「已过期」「已撤销」 | 26a |
| 列表每一行 | 标题和状态标签「有效」「已过期」「已撤销」；成员名用「、」连起来；日期区间「12-07 至 12-13」。有效期：有效的写「01-12 11:40 前有效（伦敦时间）」或「永不过期」；已过期的写「11-30 11:40 已过期（伦敦时间）」；已撤销的写「管理员 A 在 10-05 14:08 撤销（伦敦时间）」。最近打开：打开过写「最近打开 12-13 09:12」，没人打开过写「还没人打开过」，不显示打开次数 | 26a、28b |
| 行内按钮 | 有效的行有「编辑」「撤销」；已过期的行只有「编辑」；已撤销的行没有按钮，不给「编辑」 | 26a、28b |
| 空列表 | 「还没有展示页」，副句「新建一个，把链接发给甲方。」，按钮「新建展示页」放在空态卡片里；列表为空时页头不显示「新建展示页」（PM 2026-12-18 定）；不显示筛选 | 26b |
| 新建展示页 | 弹层标题「新建展示页」；字段「标题」，说明「甲方打开页面时看到的标题。」；「成员」，说明「标签页按列表里的顺序排。新建后不能再改成员和日期，只能改标题和有效期。」，已停用的成员也能选，带「已停用」标签；「从」「到」，说明「含首尾两天，按伦敦时间分天，最长 366 天。」；「有效期」选项「7 天」「30 天」「90 天」「永不过期」，默认「30 天」，下面显示「01-12 11:40 前有效（伦敦时间）。」；按钮「取消」「生成链接」 | 27a |
| 日期区间不对（`400 range_invalid`） | 「到」下面「结束日期不能早于开始日期，最长 366 天。」 | 27b |
| 链接已生成 | 弹层标题仍是「新建展示页」；提示「只显示这一次」「关掉后看不到完整的链接。现在复制，发给甲方。」；标签「展示链接，只读」；完整链接，路径是 `/s/<token>`；「01-12 11:40 前有效（伦敦时间）」；按钮「复制链接」「完成」 | 27c |
| 复制链接 | 复制成功时勾保留，按钮文字换成「已复制」，2 秒后恢复，旁边另放一个看不见的 `role="status"` 读屏提示，读出「已复制」，按钮本身不带 role。复制失败时，按钮下面加一行小字「没复制成功，请手动选中上面的链接复制。」 | 27d、27e |
| 编辑展示页 | 弹层标题「编辑展示页」；「标题」；「有效至」分日期和时间两个输入框，精确到分钟（PM 2026-12-18 定），下面说明「现在是 01-12 11:40 前有效（伦敦时间）。」，勾选「永不过期」；「要换成员或日期，就新建一个，再撤销这个。」；按钮「取消」「保存」。已过期的展示页也能编辑 | 27f |
| 撤销确认 | 标题「撤销 12 月第 2 周工时？」；正文「撤销后这个链接马上打不开，已经发出去的也一样。」「撤销不能恢复。要再给甲方看，就新建一个。」；按钮「取消」「撤销」（危险色） | 28a |
| 已撤销 | 列表页顶部平静提示「已撤销。这个链接现在打不开了。」 | 28b |

### 12.5 v1.10 文案（管理员的个人入口、自助撤销打卡）

以下规则和文案来自契约 v1.10，文案由 UI 定稿、PM 于 2026-12-18 批准。这里没列的布局和文案以 UI 的线框为准。

| 情况 | 文案或规则 | 位置 |
|---|---|---|
| 管理员导航 | 管理员底部导航仍是三项：「打卡」「成员」「审批」 | 管理员各页 |
| 管理员打卡页底部入口 | 卡片「我的记录」「我的报销」，分别进入 `#/records` 和 `#/reimbursements` | 管理员打卡页 |
| 个人子页面返回 | 「< 打卡」 | 我的记录、我的报销 |
| 管理员自己的待审批报销 | 「不能审批自己的报销，需由其他管理员处理。」 | 「我的报销」详情页（34c） |
| 管理员自己的报销详情说明 | 「提交后不能自己改，需由其他管理员处理。」（PM 2026-12-18 定） | 「我的报销」详情页（34c） |
| 管理员「我的记录」副说明 | 「点任意记录可直接修改。」（PM 2026-12-18 定） | 「我的记录」（34b） |
| 撤销进行中的打卡 | 按钮「撤销这次打卡」；确认弹层标题「撤销这次打卡？」，按钮「撤销打卡」「取消」；撤销后提示「已撤销刚才的打卡。」 | 打卡页 |
| 下班 15 分钟内撤销 | 提示「17:15 前可直接撤销（伦敦时间）」（时间为示例数据，「伦敦」跟随账本时区的城市名），按钮「撤销打卡」；确认弹层标题「撤销这条记录？」。时长沿用现有前端写法「，共 8h」（PM 2026-12-18 定） | 记录详情（36a） |
| 下班超过 15 分钟 | 「已超过 15 分钟，不能直接撤销。请点「申请修改」提交作废申请。」 | 记录 |

### 12.6 v1.11 文案（个人偏好：登录状态超时时长、界面语言）

以下规则和文案来自契约 v1.11 和 PM 2026-12-18 的定案。具体布局以 UI 的 v1.11 线框 `docs/wireframes/v111/`（#67，37a–37d）为准。

| 情况 | 文案或规则 | 位置 |
|---|---|---|
| 个人偏好入口 | 员工和管理员都能进的个人账号页，不放「账本设置」 | 个人账号页 |
| 登录状态超时时长 | 一个设置项，快捷档 4 小时、12 小时、24 小时、7 天、30 天，可自定义 1 小时到 30 天，可恢复默认 | 个人账号页 |
| 超时生效说明 | 灰字「新登录立即生效；已登录会话在下次操作时按新时长校验。」 | 个人账号页 |
| 界面语言 | 选项固定用母语原名：`自动` / `简体中文` / `繁體中文` / `English` / `हिन्दी` | 个人账号页；v1.14 起未登录页和展示页也有快捷切换 |
| 审计日志 | `user.session_timeout_changed` 显示「修改登录超时」，`user.locale_changed` 显示「切换界面语言」 | 审计日志 |

### 12.7 v1.12 文案（自选打卡时间、照片凭证、展示页）

以下规则来自契约 v1.12 和 PM 2026-12-18 的定案。具体布局和文案以 UI 的 v1.12 线框 `docs/wireframes/v112/`（#71，38a–40a）为准。

| 情况 | 文案或规则 | 位置 |
|---|---|---|
| 自选时间打卡 | 保留一键按当前时间打卡，另有自选时间的入口；可手动补录一段过去的工时 | 打卡页 |
| 自选时间校验 | 不能选未来时间；单段不超过 24 小时，可跨天；只能回溯 30 天；不能与已有记录重叠 | 自选时间弹层、手动补录 |
| 照片凭证 | 「照片凭证（可选）」，每条记录最多 3 张，有缩略图和移除按钮 | 打卡页、自选时间弹层、记录详情 |
| 展示页链接 | 有效的展示页随时可以「复制链接」「查看」；历史链接显示「历史链接未留存原文，如需查看可新建」。列表页原来的说明「链接只在新建时显示一次，丢了就撤销，再新建一个。」从 v1.12 起去掉 | 展示页列表、编辑展示页 |
| 展示打卡照片 | 勾选「展示打卡照片凭证」，默认关闭；副说明标明外部访客可见所选成员该时段的打卡照片 | 新建展示页、编辑展示页 |
| 审计日志 | `time_entry.manual_created` 显示「手动补录工时」 | 审计日志 |

### 12.8 v1.13 文案（分项目）

以下规则来自契约 v1.13 和 PM 2026-12-18 的定案。具体布局和文案以 UI 随后提交的 v1.13 线框 PR 为准。

| 情况 | 文案或规则 | 位置 |
|---|---|---|
| 项目管理 | 新建、编辑、归档、恢复项目，勾选派遣成员 | 「成员」底部入口组的「项目管理」 |
| 打卡选项目 | 项目选择行默认选中上次使用的项目；只派遣一个项目时直接显示；没有派遣任何项目时不能打卡，提示联系管理员 | 打卡页、自选时间弹层、手动补录 |
| 按项目筛选 | 成员只能按派遣给自己的项目筛选；每条记录显示所属项目名 | 记录页、成员工时页 |
| 展示页选项目 | 新建或编辑展示页时选择项目；不选表示全部项目 | 新建展示页、编辑展示页 |
| 审计日志 | `project.created`「新建项目」、`project.updated`「修改项目」、`project.archived`「归档项目」、`project.restored`「恢复项目」、`project.members_updated`「调整项目成员」 | 审计日志 |

### 12.9 v1.15 文案（过期码处理与账号联动）

以下规则和文案来自契约 v1.15 和 PM 2026-12-19 的定案。具体布局以 UI 的 v1.15 线框 `docs/wireframes/v115/`（#83，45a–46b）为准。线框 `v115-45a` 在「已用、账号已删除」的注册码行画了「删除」，按 PM 定案这一行只给「重新生成」；线框 `v115-46b` 写「原已过期记录已替换为新码」，按契约重新生成不会自动删除原记录。

| 情况 | 文案或规则 | 屏 |
|---|---|---|
| 已过期或已撤销的注册码 | 按钮「重新生成」「删除」；说明如「12-18 14:00 已过期，尚未被注册使用」「12-17 18:10 已撤销」 | v115-45a |
| 可用的码 | 按钮「撤销」，与现有一致 | v115-45a |
| 已用的注册码，关联账号已停用 | 标签「账号已停用」，按钮「去成员页」「启用账号」 | v115-45a |
| 已用的注册码，关联账号已删除 | 标签「账号已删除」，只给「重新生成」，不给「删除」；说明「原账号已删除，历史工时仍保留，审计日志不受影响」 | v115-45a |
| 删除码的行内二次确认 | 「确认删除这条已过期的重置码记录？删除后仅从列表移除，审计日志仍会保留。」，按钮「取消」「确认删除」 | v115-45b |
| 可用的重置码，目标账号已停用 | 标签「账号已停用」，按钮「启用账号」「撤销」；说明「有效期至 …，账号停用期间无法凭此码登录」 | v115-45b |
| 重置码，目标账号已删除 | 标签「账号已删除」，不给「重新生成」；已过期或已撤销时只给「删除」；说明「关联账号已删除，无法重新生成重置码」 | v115-45b |
| 成员列表筛选 | 「全部」「成员」「管理员」「已停用」「已删除」 | v115-46a |
| 已停用成员 | 标签「已停用」，按钮「重新启用」「删除账号」「管理」 | v115-46a |
| 已删除成员 | 标签「已删除」，行弱化，只读；说明「账号已删除，历史工时与审计归属仍保留」；按钮「查看工时」，不给编辑和发码 | v115-46a |
| 删除账号 | 删除前二次确认；成功后该成员出现在「已删除」筛选里 | v115-46a |
| 不能删除自己（`409 cannot_delete_self`） | 平静提示不能删除自己的账号 | 成员管理 |
| 账号已删除（`409 user_deleted`） | 平静提示这个账号已删除，刷新列表 | 成员管理、重置码 |
| 码不能删除（`409 code_not_deletable`） | 平静提示可用的码要先撤销，已用的码保留，刷新列表 | 注册码、重置码 |
| 重新生成后的一次性弹层 | 标题「已重新生成注册码」；说明沿用原备注与角色；反相码区；按钮「复制邀请链接」「复制注册码」「我已保存」；「只显示这一次。关闭后无法再次查看原文，如对方过期可随时在列表中重新生成。」 | v115-46b |
| 审计日志 | `user.deleted` 显示「删除账号」，`regcode.deleted` 显示「删除过期码」 | 审计日志 |

### 12.10 v2.3 文案（工时类型：正常 / 加班）

以下文案和规则按契约 v2.3 执行（含第 5 语乌尔都语 `ur`，RTL 排版）。

| 情况 | 文案或规则 | 屏 |
|---|---|---|
| 字段名与分段切换（`Seg`，默认「正常」） | `zh-CN`：`工时类型`（正常 / 加班）；`zh-HK`：`工時類型`（正常 / 加班）；`en-GB`：`Work type`（Regular / Overtime）；`hi`：`कार्य प्रकार`（सामान्य / ओवरटाइम）；`ur`：`کام کی قسم`（معمول / اوور ٹائم） | 打卡、补记、管理员新建/改工时、修改申请 |
| 列表、打卡状态条与展示页加班标签 | 仅在 `isOvertime === true` 时挂 `.tag.warn`（`加班` / `加班` / `Overtime` / `ओवरटाइम` / `اوور ٹائم`），无图标、无金额/倍率；正常班不挂标签 | 打卡进行中、我的记录、成员工时、公开展示页 `/s/` |
| 审批 diff | 仅 `isOvertime` 变更时显示一行（`字段：旧值 → 新值`，用五语全词）；未改不显示 | 审批队列 |

## 13. 里程碑

M0 规格和契约冻住 → M1 账号、注册码、引导 → M2 打卡、报销、修改申请（含审批和管理员改工时） → M3 账本设置与成员管理 → M4 展示页 → M5 部署（需 Panda 批）。部署说明见 [docs/DEPLOY.md](DEPLOY.md)。

v1.4 的范围（契约 §10）：
- M2：契约 §5.3、§5.4、§5.5 全部（含批准和驳回）、§5.6 的工时和报销管理员接口、`GET /api/admin/audit-log`、§6.3 总计（`/api/me/totals`、`/api/admin/totals`）。
- M3：账本时区设置（`GET/PATCH /api/admin/settings`）和成员管理的管理员界面（接口 §5.2 已在 M1 实现）。
- M4：展示页；总计复用 M2 的 §6.3 函数。

### 8.8 安装包下载地址

- `GET /api/config` 的 `appDownloadUrl` 是签名 APK 的下载地址，供 Android 和 HarmonyOS 4 及更早版本使用。
- `GET /api/config` 新增可选字段 `harmonyDownloadUrl`，由环境变量 `HARMONY_DOWNLOAD_URL` 提供，是 HarmonyOS NEXT（HarmonyOS 5 及以后）签名 HAP 的下载地址。只接受 `https://`，否则为 `null`。
- HarmonyOS NEXT 的安装弹窗只读取 `harmonyDownloadUrl`。没有值时退回网页的「添加到桌面」，不提供 APK。
- `GET /api/config` 新增可选字段 `ubuntuDownloadUrl`，由环境变量 `UBUNTU_DOWNLOAD_URL` 提供，是 Ubuntu Phone（Ubuntu Touch）`.click` 安装包的下载地址。只接受 `https://`，否则为 `null`。Ubuntu Phone 的安装弹窗只读取 `ubuntuDownloadUrl`。没有值时退回网页的「添加到桌面」，不提供 APK 或 HAP。

### 8.9 v2.3：工时类型（正常 / 加班）

契约 v2.3（PM 2026-12-20 定案）。字段级细节以 `docs/contract.md` 为准。

- **只记类型、不算钱**：每条工时记录增加布尔标记 `isOvertime`（默认 `false`），区分「正常」与「加班」；系统仍不存时薪、加班倍率或任何金额。
- **全入口覆盖**：打卡上班、补记工时、管理员新建/直接改工时、员工发起修改申请均支持通过 `Seg` 选择「正常 / 加班」；编辑或发起修改申请时默认回填原记录的 `isOvertime`，审批通过后落库并写入审计快照；`AUDIT_ACTIONS` 维持 60 个。
- **列表与展示页**：内部工时列表与公开展示页 `/s/<token>`（`ShareSlice.isOvertime`）仅在加班条目上展示克制标签，正常班不挂标签；展示页仍零金额、零倍率、零邮箱、零备注、零内部 ID；时长汇总不变。
- **存储兼容**：`ledger-store` 中缺少 `is_overtime` 的历史记录按 `false` 读取，无需破坏性迁移；`sqlite-import` 导入旧库时自动补 `false`。

### 8.10 v2.7：多用户结算与流式 ZIP 导出

契约 v2.7（完整适配 `PandaQuQ/worklog` 结算与导出能力，原生支持多用户与多币种）。字段与接口细节以 `docs/contract.md` 为准。

- **结算模型**：管理员在「结算」页按日期范围（最长 366 天）、成员与项目实时预览（不落库），按「成员 × 项目」独立勾选正常工时、加班工时，以及按成员勾选已批准报销（分币种汇总，不跨币种相加）；确认后生成不可删除的结算历史并按条目细粒度标记已结与锁定。
- **锁定与撤销**：已结工时与报销自动锁定（禁止员工直改/自撤销/提修改申请，也禁止管理员直接修改/作废/驳回，返回 `409 record_settled`）；管理员可单条撤销结算（仅标 `undoneAt`，按剩余有效结算行重算每条记录的已结状态，严禁旧快照覆盖）。
- **多用户权限（含 v2.7.1）**：管理员可单选、多选或全选所有成员进行预览、结算、撤销与导出；普通成员可在「我的结算 / 导出」预览、安排确认并导出**本人**记录（服务端强制锁本人 `user_id`，前端不暴露他人选择器），且仅可撤销本人发起的个人结算（管理员发起的结算对成员只读、仅可导出本人 ZIP）；公开展示页 `/s/<token>` 保持零结算、零金额、零导出。
- **流式 ZIP 导出**：导出包内含 `settlement.xlsx`（结算总表、项目明细、每日明细、时段明细、报销明细 5 张表）+ `receipts/`（报销收据原件 `RYYYYMMDD-NN-a.<ext>`）+ `attachments/`（打卡照 `TYYYYMMDD-NN-a.<ext>` 与修改记录附件 `VYYYYMMDD-NN-a.<ext>`），原件保留魔数扩展名并以 `STORE` 流式打包；磁盘缺文件时附 `missing-files.txt` 而不中断导出。
