# client-timesheet 后端数据模型与 API 契约（v2.8）

仓库：`PandaQuQ/client-timesheet`（private）。本文只写契约，不含代码。栈：后端 Node + TS + SQLite，前端 React 18 + Vite + TS；契约本身与栈无关（REST + JSON）。
状态：**v1.10**（v1.9 已随 #56 合入 main `7f55474`；v1.10 由 PM 2026-12-18 定，待 PM 审批。v1.9 起草时：待 PM 审批；在 v1.8 基础上为 M4 展示页只增不改补充审计 action、targetKind 和展示页规则）。之后改契约要走 PR + PM 批准。不读、不改 `/workspace/worklog`；打卡页代码复用由前端另行处理。

**v1.1 变更**（只增不改，PM 2026-12-13 批准）：
1. `429 too_many_attempts` 的所有返回都带响应头 `Retry-After`（秒）和 `details.retryAfterSeconds`（整数）；通用提示文案不变。
2. `entry` JSON 增加 `latestChangeRequest: {id, status, updatedAt} | null`，凡返回 entry 的地方都带。
3. `POST /api/auth/register/check` 响应增加 `kind: 'signup'|'password_reset'`；`presetRole`、`presetDisplayName` 只在 `signup` 时出现。
4. `409 entry_overlap` 增加 `details.conflicting: {id, startedAt, endedAt}`（冲突记录必属同一用户）。
5. 显示名在全部用户（含已停用）里唯一：新增列 `display_name_norm`；冲突返回 `409 display_name_taken`。

**v1.2 变更**（只增不改，另有两处修正）：
1. reimbursement JSON 增加 `latestChangeRequest: {id, status, updatedAt} | null`（`target_kind='reimbursement'`），语义同 v1.1 的 entry；所有返回报销的接口都带。
2. 修正：§3 密码策略里的 `400 weak_password` 改为 `422 weak_password`，与 §5.1 一致。
3. 修正：§1.1 `display_name_norm` 改为由应用计算 `NFKC(trim(display_name)).toLowerCase()`，不用 SQLite 的 `lower()`（PM 2026-12-13 定）。
4. 补全此前未定义的响应结构：注册码列表项、展示页列表项、`changeRequest`、`auditRow`、注册返回的 `user`、两个 totals 接口的响应体、TOTP confirm 的响应。
5. 补全 `POST /api/auth/webauthn/register/verify` 的响应：`200 {id, createdAt, recoveryCodes: string[] | null}`，规则同 TOTP confirm。

**v1.3 变更**（只增不改，PM 2026-12-13 批准）：
1. 补全 M1 实现中契约未定义的请求和响应结构：WebAuthn 四个接口的请求、通行密钥列表、重新生成恢复码、`DELETE /api/auth/totp` 的 JSON body（见 §3.1、§3.2、§5.1）。
2. 新增 `GET /api/auth/session`：`mfa_pending`、`enroll_required`、`active` 三种会话都能调，只返回 `{state, methods, csrfToken}`；没有有效会话时返回 `401 unauthenticated`。`GET /api/me` 不变。
3. 新增 `500 internal_error`：响应不带堆栈和任何内部信息。
4. `GET /api/users` 仅管理员可用，员工调用返回 `404`；员工看自己的资料走 `GET /api/me`。
5. 密码重置码默认 24 小时有效，最长 72 小时；签发新码时撤销该用户旧的有效重置码，每撤销一个写一条 `regcode.revoked`（`kind=password_reset`）。
6. 会话每次升级为 `active`（`mfa_pending→active` 和 `enroll_required→active`）都换发新的会话 token，防会话固定；`POST /api/auth/totp/confirm` 和 `POST /api/auth/webauthn/register/verify` 的响应增加 `csrfToken`。
7. 通用规则：管理员专用接口对员工一律返回 `404`。

**v1.4 变更**（PM 2026-12-13 批准；M2）：
1. **报销可作废（G1）**：报销状态增加 `'void'`（表 CHECK 和类型 `Reimbursement["status"]`）；批准针对报销的 `op:'void'` 修改申请后，状态置为 `void`，`version+1`；员工列表默认隐藏 void，与作废的工时记录一致。
2. **打卡重叠与时间上限（G2）**：进行中（open）的记录按 `[startedAt, +∞)` 参与重叠判断；管理员新建/修改和修改申请 diff 里的 `startedAt`/`endedAt` 必须 ≤ 服务器当前分钟，否则 `422 validation_failed {field}`；因此上班/下班不会产生重叠；冲突记录是 open 时 `details.conflicting.endedAt` 为 `null`，共享类型 `TimeEntryRange.endedAt` 变为 `IsoMinute | null`。**这是对「只增不改」原则的一次性例外，经 PM 批准**：理由是目前没有任何部署，唯一的使用方是本仓库的前端，类型通过 `shared/contract.ts` 共享，类型检查会标出所有需要改的地方；此后的契约变更全部回到只增不改。
3. **收据上传格式（G3）**：`POST /api/files` 的 multipart 格式、大小和类型判断、错误码、存储位置和下载文件名（见 §5.4、§1.6）。
4. **里程碑范围（S1）**：M2 = §5.3、§5.4、§5.5 全部、§5.6 的工时和报销管理员接口、`GET /api/admin/audit-log`、§6.3 总计（`/api/me/totals`、`/api/admin/totals`）；M3 = 账本时区设置和成员管理；M4 = 展示页（见 §10）。
5. **补全契约原来没写的规则（D1–D10）**：首尾相接不算重叠；下班使 `version+1`；管理员调 `POST /api/change-requests` 返回 404；对 void 目标发申请返回 `422 targetId`；`receiptFileId` 必须属于报销所有者；`Idempotency-Key` 格式；`range_invalid` 只在 `from` 和 `to` 都给时检查；管理员原因长度；报销审批可重复做；`expenseDate` 的校验。另外说明 `POST /api/files` 是 CSRF 规则 ③ 的唯一例外。
6. **CSRF 例外的范围**：`POST /api/files` 的 multipart 例外**只**放宽 CSRF 规则 ③（只接受 `application/json`）这一条；第 ① 条的 `X-CSRF-Token` 和第 ② 条的 `Origin` 校验仍然必须通过（见 §3）。
7. **M3 之前的账本时区**：在 M3 实现账本时区设置之前，§6.3 的总计和跨午夜切分都使用默认时区 `Europe/London`（见 §6.3）。
8. **对已作废记录的管理员操作**：管理员修改或作废已经是 `void` 的工时记录或报销，返回 `422 validation_failed`，`details.field = 'status'`（见 §5.6）。
9. **目标已作废时批准申请**：批准一条目标已经是 `void` 的修改申请，返回 `409 target_changed`，因为目标的 `version` 已经增加，沿用现有的版本检查逻辑（见 §5.5）。

**v1.5 变更**（只增不改，PM 2026-12-13 在群里批准；来自前端 PR #27 提出的契约缺口）：
1. **报销类别**：报销增加 `category`，创建时必填，响应里不为空；取值 `'transport' | 'meals' | 'lodging' | 'supplies' | 'other'`（中文：交通、餐饮、住宿、办公用品、其他）。缺失或不在枚举内返回 `422 validation_failed {field:'category'}`。管理员修改报销和修改申请的 reimbursement diff 都可以改它（见 §1.5、§5.4、§5.5）。
2. **修改申请响应包装**：§5.5 中所有返回单个修改申请的成功响应（创建的 `201`，详情、撤回、批准、驳回的 `200`）都包装为 `{changeRequest}`；列表仍为 `{items, nextCursor}`（见 §5.5）。
3. **收据元数据**：reimbursement JSON 增加 `receipt: {mime, sizeBytes} | null`，没有 `receiptFileId` 时为 `null`；`mime` 是 `image/jpeg`、`image/png`、`image/webp`、`application/pdf` 之一。客户端文件名仍然不存储、不返回（见 §5.4）。
4. **时间校验 422 的原因**：`startedAt`/`endedAt` 的时间校验 `422 validation_failed`（结束不晚于开始、晚于服务器当前分钟）在 `details.field` 之外增加 `details.reason: 'before_start' | 'after_now'`：`endedAt <= startedAt` → `before_start`；任何时间晚于服务器当前分钟 → `after_now`。适用于管理员新建、管理员修改和修改申请 `proposedDiff`（见 §5.3、§5.5、§5.6）。
5. **管理员不能审自己的修改申请和报销**：本人的修改申请和本人的报销，**批准和驳回**都返回 `403 self_approval_forbidden`，按 §4 执行。只有一个管理员时，他自己的修改申请和报销没有人能审批（见 §5.5、§5.6）。
6. **管理员修改没有可改字段**：管理员 PATCH 工时或报销时，如果请求体里没有任何可改字段、只有 `reason`（以及 `expectedVersion`），返回 `422 validation_failed {field:'body'}`。与 §5.5 修改申请的规则一致：如果带上来的可改字段比较后值都没变，也算空 PATCH，同样返回 `422 validation_failed {field:'body'}`，不写审计行；如果至少有一个字段的值真的变了，只更新、只在审计里记录（before/after）真正变了的字段（见 §5.6）。
7. **总计的 `userIds`**：`GET /api/admin/totals` 的 `userIds` 里有不存在的用户 id 时，返回 `422 validation_failed {field:'userIds'}`；省略 `userIds` 表示统计全部用户（见 §5.6）。
8. **员工在列表接口里传别人的 id**：员工在列表接口里传别人的 `userId` 或 `requesterId`，返回 `404 not_found`；传自己的 id 可以；员工不传时只返回自己的记录（见 §5.3、§5.4、§5.5）。
9. **管理员的工时列表**：管理员调 `GET /api/time-entries` 不带 `userId` 时，返回全部用户的记录（见 §5.3）。
10. **修改申请的审计归属**：修改申请的审计行挂在目标记录上（`target_kind`/`target_id` 是那条工时记录或报销），修改申请的 id 写在 `meta` 里，这样一条记录的历史是完整的（见 §1.10）。
11. **总计 `userIds` 的上限**：`GET /api/admin/totals` 的 `userIds` 最多 200 个 id（去重后计数），超过返回 `422 validation_failed {field:'userIds'}`；给了 `userIds` 但去掉空白后为空时，也返回同样的 `422 validation_failed {field:'userIds'}`（见 §5.6）。
12. **审计日志的 `action` 枚举**：列出 `GET /api/admin/audit-log` 会返回的全部 `action` 值，共 40 个，按 `server/` 实际写入的值列出，并注明各组的 `targetKind`；列表只增不改，以后只会新增；客户端遇到不认识的 `action` 时，退回只显示 before/after（见 §5.6）。

**v1.6 变更**（只增不改，M3；PM 2026-12-13 在群里定了 M3 范围）：
1. **账本时区设置接口**：`GET /api/admin/settings` 返回 `200 {ledgerTimezone}`；`PATCH /api/admin/settings` 请求 `{ledgerTimezone}`，返回 `200 {ledgerTimezone}`，返回的是规范化后的值；`ledgerTimezone` 缺失、不是字符串或不是可接受的时区名时返回 `422 validation_failed {field:'ledgerTimezone'}`；新值和当前值相同时返回 `200`，不写审计（见 §5.6）。
2. **时区名的接受和规范化，以及时区列表接口**：新增 `GET /api/admin/settings/timezones`（仅 admin），返回 `200 {timezones: string[]}`，内容是服务端 `Intl.supportedValuesOf('timeZone')` 的列表，前端下拉只用这个列表。`PATCH /api/admin/settings` 接受服务端 ICU 认识的任何别名（例如 `Europe/Kyiv`），存成该列表里对应的规范名，响应返回存下来的 `{ledgerTimezone}`，前端以响应为准。输入不含 `/` 时（例如 `EST`、`GB`、`UTC`），在交给 ICU 解析之前就拒绝，返回 `422 validation_failed {field:'ledgerTimezone'}`；固定偏移（如 `+01:00`、`Etc/GMT-1`）也返回同样的 `422`。存下来的名字以服务端 ICU 为准，列表里的旧名（例如 `Europe/Kiev`、`Asia/Calcutta`）原样存储；城市显示名只由前端处理，不改变存下来的值。别名换成的规范名与当前值相同时算没变，返回 `200`，不写审计（见 §5.6）。
3. **审计**：修改账本时区写 `settings.ledger_timezone_changed`，`before`/`after` 记录 `{ledgerTimezone}` 的旧值和新值；该 action 加入 `AUDIT_ACTIONS`，共 41 个（见 §1.10、§5.6）。
4. **改时区追溯全部历史**：改时区会按新时区重新划分所有历史记录的每日和每周汇总；工时列表和审计日志的 `from`/`to` 边界、`GET /api/me` 返回的 `ledgerTimezone`、M4 展示页的汇总都按当前的 `ledgerTimezone` 计算。汇总不落库、按需计算，没有缓存（见 §6.3、§7）。
5. **整数分钟和夏令时边界测试**：每天的分钟数保持整数，各天之和等于总分钟数；必须有 2026-03-29 和 2026-10-25（Europe/London 夏令时切换日）的边界测试（见 §6.3）。
6. **成员列表和修改的现有行为**：`GET /api/users` 的 `status` 或 `role` 非法时返回 `422 validation_failed`，`details.field` 为对应参数；`PATCH /api/users/:id` 请求体没有任何字段时返回 `422 validation_failed {field:'body'}`；提交的值和当前值全部相同时返回 `200`，不写审计。不加成员搜索和成员详情接口（见 §5.2）。
7. **角色和停用的连带行为**：改角色或停用会撤销该用户的全部会话；升为 admin 时 `mfa_required` 置为 1，如果该用户没有二步，下次登录进入 `enroll_required`。管理员可以停用或降级自己，由 `409 last_admin` 保证至少保留一个 active 管理员。成员修改没有版本号，并发修改时后写覆盖先写（见 §5.2）。
8. **停用成员的影响**：停用不会关闭进行中的打卡，也不会改变待处理的修改申请和报销；管理员可以给停用成员代建工时；给停用成员签发密码重置码返回 `422 validation_failed {field:'status'}`。总计和列表包含停用成员（见 §5.2、§5.6）。
9. **对自己的安全操作**：管理员可以对自己重置二步、撤销会话，结果是自己被登出（见 §5.2）。
10. **注册码列表按类型过滤**：`GET /api/registration-codes` 增加可选参数 `kind=signup|password_reset`，非法值返回 `422 validation_failed {field:'kind'}`（见 §5.2）。
**v1.7 变更**（只增不改，M3；PM 2026-12-13 定了 UI姐提出的契约缺口 B1–B11）：
1. **B1 设置审计的 before/after**：`settings.ledger_timezone_changed` 的 `before`/`after` 为 `{ledgerTimezone}` 的旧值和新值（规范化后的名字），与 v1.6 第 3 项一致，不变（见 §1.10、§5.6）。
2. **B2 管理员重置二步**：`POST /api/users/:id/mfa/reset` 清除目标用户的 TOTP 验证器、全部通行密钥和恢复码，并撤销该用户的全部会话，返回 `204`。目标是管理员时，下次登录进入 `enroll_required`；目标是员工时，员工的二步是可选的，下次登录直接进入 `active`，不要求绑定。目标本来没有任何二步（没有 TOTP、没有未撤销的通行密钥、没有恢复码）时，仍返回 `204`，不写 `mfa.reset_by_admin` 审计行；这次确实撤销了会话时写 `user.sessions_revoked`，一个会话都没有撤销时不写 `user.sessions_revoked`（见 §3.1、§5.2）。
3. **B3 已停用成员改角色**：`PATCH /api/users/:id` 对已停用的成员提交与当前不同的 `role` 时，返回 `422 validation_failed {field:'status'}`，不修改任何字段（见 §5.2）。
4. **B4 成员修改的响应**：`PATCH /api/users/:id` 成功时返回 `200`，响应体是修改后的 `UserSummary`（见 §5.2）。
5. **B5 `UserSummary` 增加 `hasOpenEntry`**：`UserSummary` 增加必填字段 `hasOpenEntry: boolean`，表示该成员当前有一条进行中的打卡（`status='open'`，即 `ended_at` 为空且未作废）。`GET /api/users` 的列表项和 `PATCH /api/users/:id` 的响应都带这个字段（见 §5.2）。
6. **B7 对自己的操作**：管理员对自己重置二步、撤销会话或停用自己时，先返回成功响应（`204` 或 `200`），会话在响应之后失效；调用者的下一个请求返回 `401 unauthenticated`（见 §5.2）。
7. **B11 展示页时区和 `users.timezone`**：展示页页头的 `timezone` 是当前账本时区 `settings.ledger_timezone`，按 D4 追溯，改账本时区后展示页页头和汇总都按新时区。`users.timezone` 保留为保留字段，只影响该用户自己界面的默认显示，M3 起不参与按天划分和任何汇总（见 §6.2、§7）。
**v1.8 变更**（只增不改，M3；PM 2026-12-13 定）：
1. **设置审计的 targetKind**：`settings.ledger_timezone_changed` 的审计行使用 `targetKind:'settings'`、`targetId:'ledger_timezone'`。`targetKind` 的取值因此增加 `settings`（见 §1.10、§5.6）。
2. **没有会话可撤销时不写审计**：`POST /api/users/:id/sessions/revoke` 如果没有实际撤销任何会话（目标用户没有有效、未过期的会话），仍返回 `204`，但不写 `user.sessions_revoked` 审计行，与 D2「没变化就不写审计」一致；实际撤销了至少一个会话时，照常写 `user.sessions_revoked`（见 §5.2）。
3. **CLI 重置二步的审计**：命令行 `reset-mfa` 与 HTTP 的 B2 规则相同：没有清除任何二步时不写 `mfa.reset_by_admin`；`user.sessions_revoked` 只在实际撤销了至少一个会话时写（见 §1.10）。
**v1.9 变更**（只增不改，M4；PM 2026-12-13 定）：
1. **展示页审计 action 和 targetKind**：`share.created`、`share.updated`、`share.revoked` 加入 v1.5 第 12 项的 `action` 枚举和 `AUDIT_ACTIONS`，共 44 个。这三个审计行的 `targetKind` 为 `share_page`，`targetId` 为展示页 id；`targetKind` 的取值因此增加 `share_page`（见 §1.10、§5.6）。
2. **展示页响应键名契约测试的例外**：§6.2 的键名正则不放宽，字段不改名。唯一的例外键是 `generatedAt`（它包含 “rate”）；测试断言命中的键只有这一个（见 §6.2）。
3. **创建展示页的 `userIds` 和 `title`**：`POST /api/share-pages` 的 `userIds` 去重后为 1–200 个，重复的 id 去掉，保留第一次出现的位置和顺序；`title` 去掉首尾空白后为 1–80 个字符（按 Unicode 码点计）。不满足时返回 `422 validation_failed`，`details.field` 为 `userIds` 或 `title`（见 §6.1）。
4. **`expiresAt`**：必须是整分钟的将来时刻，或 `null` 表示永不过期；创建时不传则默认为创建时刻加 30 天（截断到整分钟）。不满足时返回 `422 validation_failed {field:'expiresAt'}`（见 §6.1）。
5. **重复撤销**：对已撤销的展示页再次调用 `POST /api/share-pages/:id/revoke` 返回 `204`，保留第一次撤销的时间和撤销人，只写 1 条 `share.revoked` 审计行（见 §6.1）。
6. **修改已撤销或已过期的展示页**：`PATCH /api/share-pages/:id` 可以修改已撤销和已过期的展示页。已撤销的展示页修改后仍是已撤销；已过期的展示页把 `expiresAt` 延长到将来（或改为 `null`）后恢复为有效（见 §6.1）。
7. **访问计数**：`access_count` 和 `lastAccessedAt` 每个展示页每分钟最多写一次，因此短时间内的多次访问会被少计（见 §1.8、§6.2）。

**v1.10 变更**（只增不改；PM 2026-12-18 定）：
1. **管理员的个人记录和报销**：管理员可以进入员工端的个人页面 `#/records` 和 `#/reimbursements`，也可以提交报销。后端不用改：`GET /api/time-entries`、`GET /api/time-entries/:id`、`GET /api/reimbursements`、`GET /api/reimbursements/:id`、`POST /api/reimbursements` 和 `POST /api/files` 的 Role 都是「会话」，管理员的 active 会话都能调；管理员看自己的记录或报销时带 `?userId=<自己的 id>`。管理员提交的报销归管理员自己，审批仍受 `403 self_approval_forbidden` 限制：管理员不能批准或驳回自己的报销。管理员看、改自己的工时记录仍走现有的管理员直接修改和作废（`PATCH /api/admin/time-entries/:id`、`POST /api/admin/time-entries/:id/void`）；管理员仍然不能发起修改申请（`POST /api/change-requests` 对管理员返回 `404 not_found`）。接口和字段都不变，只补充角色说明（见 §5.3、§5.4）。
2. **自助撤销打卡**：新增 `POST /api/time-entries/:id/self-void`，员工或管理员一键把自己的工时记录置为 `void`（状态仍是现有的 `'void'`，不物理删除，不需要数据库迁移）。可以撤销的是：(a) 自己进行中（`open`）的记录，没有时间限制；或 (b) 自己已提交（`closed`）的记录，服务器当前时刻减 `endedAt` 不超过 15 分钟（正好 15 分钟算在内）。两种情况都要求这条记录上没有 pending 的修改申请。超过 15 分钟返回 `409 void_window_expired`，仍走修改申请。请求体 `{expectedVersion}`，版本不符返回 `409 version_conflict`。新增错误码只有 `void_window_expired`（409）；记录上有 pending 修改申请时沿用现有的 `409 change_request_pending`。新增审计 action `time_entry.self_voided`，`targetKind` 为 `time_entry`，`AUDIT_ACTIONS` 共 45 个（见 §5.3、§1.10、§5.6）。

**v1.11 变更**（只增不改；个人偏好：登录状态超时时长 + 界面语言；PM 2026-12-18 定，Panda 要求每个用户都能设置登录超时、并能自选时长，从几小时到一个月，界面语言用 `zh-HK` 而不是 `zh-TW`）：
1. **个人偏好，按用户保存**：每个用户（员工和管理员）各自设置自己的登录状态超时时长和界面语言，存在 `users` 表的新列里，不放管理员的账本设置（`GET/PATCH /api/admin/settings` 和 `settings` 表不变）。入口在个人账号页，员工和管理员都能进，不放仅管理员可见的 `#/settings`（见 §1.1、§5.1）。
2. **数据库迁移 v4（一次迁表，v1.12 不再改表结构）**：`users` 新增两列：
   - `session_timeout_hours INTEGER NULL CHECK (session_timeout_hours IS NULL OR (session_timeout_hours >= 1 AND session_timeout_hours <= 720))`：`NULL` 表示用角色默认值。
   - `locale TEXT NOT NULL DEFAULT 'auto' CHECK (locale IN ('auto', 'zh-CN', 'zh-HK', 'en-GB', 'hi'))`。
   已有用户迁移后两列分别为 `NULL` 和 `'auto'`，行为与现在相同（见 §1.1）。
3. **登录状态超时时长 `sessionTimeoutHours`**：单个字段，取整数 `1..720`（单位小时，即 1 小时到 30 天），或 `null`（恢复角色默认值）。员工和管理员用同一个范围。界面提供快捷档 `4`、`12`、`24`、`168`、`720` 小时（4 小时 / 12 小时 / 24 小时 / 7 天 / 30 天），也允许在 `1..720` 内自定义小时数。
   - 设为整数 `h`（`1..720`）时：空闲时长 = `h` 小时；绝对时长 = `min(720, max(h, 168))` 小时，即至少 7 天、最多 30 天。例如 `h = 4` 时空闲 4 小时、绝对 7 天；`h = 168` 时两者都是 7 天；`h = 720` 时两者都是 30 天。
   - 为 `null` 时用角色默认值，与现在相同：管理员空闲 12 小时、绝对 7 天；员工空闲 7 天、绝对 30 天。
   - 会话 cookie `__Host-sid` 的 `Max-Age` 等于生效的绝对时长。
   - `mfa_pending` / `enroll_required` 半会话仍固定 10 分钟，不可设置。
   - 生效：新登录（以及会话升级为 `active` 时）按用户当前的设置签发会话和 cookie `Max-Age`。已有会话在下一次请求时，按用户当前生效的空闲和绝对时长判断是否过期：绝对时长从会话成为 `active` 的时刻起算，空闲时长从 `last_seen_at` 起算；已超过的按现有规则返回 `401 unauthenticated`，需要重新登录。未过期时，续期（`touch`）按当前生效的空闲时长计算，且不超过当前生效的绝对到期时刻。保存设置时不撤销任何会话，也不把用户踢下线。
   - 改角色：范围对两种角色相同，已存的 `session_timeout_hours` 在改角色后仍然有效，不清除、不改写；为 `NULL` 的用户改角色后按新角色的默认值（见 §5.2 改角色会撤销该用户全部会话，重新登录时按新角色默认值签发）。
4. **界面语言 `locale`**：`'auto' | 'zh-CN' | 'zh-HK' | 'en-GB' | 'hi'`，默认 `'auto'`。v1.11 只保存和返回这个值；全站四语界面在 v1.12 实现。v1.12 的解析规则：
   - 已登录用户的 `locale` 不是 `'auto'` 时，以服务器保存的 `locale` 为准。
   - `locale` 为 `'auto'`，或未登录页（`/login`、`/register`、`/redeem`）和展示页 `/s/<token>`，按浏览器语言（请求的 `Accept-Language` 或 `navigator.languages`）匹配：`zh-HK`、`zh-MO`、`zh-TW`、`zh-Hant` 及它们的下级标签都映射到 `zh-HK`（香港繁體職場用語，不用台灣用語）；其他中文标签映射到 `zh-CN`；`en` 及其下级标签映射到 `en-GB`；`hi` 及其下级标签映射到 `hi`；都不匹配时回退 `zh-CN`。
   - 未登录页和 `/s/<token>` 提供快捷语言切换。
   - 语言选项固定用母语原名显示：`自动` / `简体中文` / `繁體中文` / `English` / `हिन्दी`。
   - 四种语言的文案要符合各自语言环境，不用机器翻译：`zh-CN` 简体中文，`zh-HK` 香港繁體職場用語，`en-GB` 英式英语，`hi` 自然的印地语。
5. **接口**：
   - `GET /api/me` 的响应增加 `preferences: {sessionTimeoutHours: number | null, locale}`。后端实现 v1.11 后总是返回 `preferences`。`shared/contract.ts` 里 `MeResponse.preferences` 暂定为可选，这样后端实现之前现有的 `server/` 仍能通过类型检查。
   - 新增 `PATCH /api/me/preferences`：员工和管理员的 active 会话都能调，需要 CSRF。请求体 `{sessionTimeoutHours?: number | null, locale?}`，两个字段都可选，但至少要有一个；请求体为 `{}` 或没有任何已知字段时返回 `422 validation_failed {field:'body'}`。`sessionTimeoutHours` 不是 `null` 也不是 `1..720` 的整数时返回 `422 validation_failed {field:'sessionTimeoutHours'}`；`locale` 不在上面五个值里时返回 `422 validation_failed {field:'locale'}`。提交的值与当前保存的值全部相同时返回 `200`，不写审计。成功返回 `200 {preferences}`，`preferences` 是保存后的值（见 §5.1）。
6. **审计**：新增 `user.session_timeout_changed` 和 `user.locale_changed`，`targetKind` 为 `user`，`targetId` 为调用者自己的 id。`user.session_timeout_changed` 的 `before`/`after` 为 `{sessionTimeoutHours}` 的旧值和新值；`user.locale_changed` 的 `before`/`after` 为 `{locale}` 的旧值和新值。同一次 `PATCH /api/me/preferences` 同时改了超时和语言时，两条审计各写一条。两个 action 加入 `AUDIT_ACTIONS`，共 47 个。审计日志里的中文名：`user.session_timeout_changed` 为「修改登录超时」，`user.locale_changed` 为「切换界面语言」（UI 定）（见 §1.10、§5.6）。

**v1.12 变更**（只增不改；打卡升级：自选打卡时间、手动补录、可选照片凭证；展示页链接随时可查、可选展示打卡照片；PM 2026-12-18 定，来自 Panda 的要求：允许用户自由选择打卡时间、打卡时可选上传照片凭证、管理员生成的展示页可选是否展示打卡凭证、生成的页面链接随时都能查看）：
1. **自选打卡时间**：默认的一键上班、下班打卡不变，按服务器当前时间记录。`POST /api/clock/in` 和 `POST /api/clock/out` 的请求体新增可选字段 `at`（UTC ISO-8601，秒截断到分钟后落库），传了 `at` 就按 `at` 记录这次上班或下班的时刻，不传时与现在相同。员工和管理员都能对自己使用（见 §5.3）。
2. **手动补录一段过去的工时**：新增 `POST /api/time-entries/manual`，请求体 `{startedAt, endedAt, note?, photoIds?}`，直接写入一条已提交（`closed`）的记录，不需要审批。字段名沿用 entry 的 `startedAt`/`endedAt`。需要 `Idempotency-Key`，规则同打卡。成功返回 `201 {entry, serverNow}`（见 §5.3）。
3. **自选时间和手动补录的校验**（按顺序判断，字段都按截断到分钟后的值比较）：
   - 格式：`at`、`startedAt`、`endedAt` 必须是合法的 UTC ISO-8601 时间，否则 `422 validation_failed`，`details.field` 为对应字段。手动补录缺少 `startedAt` 或 `endedAt` 同样 `422`。
   - 不能是未来时间：晚于服务器当前分钟时返回 `422 validation_failed`，`details.field` 为对应字段，`details.reason = 'after_now'`（沿用 v1.5）。
   - 只能回溯 30 天：早于服务器当前时刻减 30 天（正好 30 天算在内）时返回 `422 validation_failed`，`details.field` 为对应字段，`details.reason = 'before_lookback'`（v1.12 新增的 `reason` 取值）。更早的记录由管理员修改。
   - 下班（或结束）必须晚于上班（或开始）：截断到分钟后不晚于开始时间时，下班打卡沿用 `409 entry_too_short`，手动补录返回 `422 validation_failed {field:'endedAt', reason:'before_start'}`。
   - 单段不超过 24 小时：`endedAt - startedAt` 超过 1440 分钟时返回 `422 validation_failed {field:'endedAt', reason:'too_long'}`（v1.12 新增的 `reason` 取值）。正好 24 小时允许。允许跨天（例如夜班）。
   - 不与本人已有的有效记录重叠：与本人任何非 `void` 的记录（open 或 closed）重叠时返回 `409 entry_overlap`，`details.conflicting` 同 v1.1/v1.4，重叠按半开区间判断。自选时间上班后形成的进行中记录按 `[startedAt, +∞)` 判断。
   - 状态：自选时间上班时已有进行中的记录，返回 `409 already_clocked_in`；下班时没有进行中的记录，返回 `409 not_clocked_in`。手动补录不受是否有进行中的记录影响，只要不重叠。
   - 不传 `at` 的一键打卡规则全部不变，不检查 30 天回溯和 24 小时上限。
4. **来源与审计**：`time_entries.source` 新增取值 `'manual'`，手动补录的记录 `source = 'manual'`；自选时间的上班、下班仍是 `source = 'clock'`。新增审计 action `time_entry.manual_created`（「手动补录工时」），`target_kind` 为 `time_entry`，`after` 为新记录快照。自选时间的上班、下班仍写现有的 `time_entry.clock_in` / `time_entry.clock_out`。这三种审计行在请求带了自选时间或是手动补录时，`meta` 记录 `customTime: true`、所选时间（`startedAt`/`endedAt`）和实际提交时刻 `submittedAt`（审计行的 `at` 即实际提交时刻）。带照片时 `meta.photoIds` 记录附上的照片 id。`AUDIT_ACTIONS` 共 48 个（见 §1.4、§1.10）。
5. **可选照片凭证**：上班打卡、下班打卡和手动补录都可以选传照片，不传也不影响一键打卡。每条记录最多 3 张照片。
   - 上传复用 `POST /api/files`（同一个 `FILES_DIR`、按魔数判断类型、单个 ≤ 5 MiB）。照片只接受 `image/jpeg`、`image/png`、`image/webp`；上传的是 PDF 时上传本身仍成功（接口不变），但附到工时记录时返回 `422 validation_failed {field:'photoIds'}`。
   - 三个接口的请求体都新增可选字段 `photoIds: string[]`，是 `POST /api/files` 返回的文件 id，按数组顺序显示。每个 id 必须是调用者本人上传、类型为上述三种图片、没有附在其他工时记录或报销上的文件；加上这条记录已有的照片后不能超过 3 张；重复的 id 返回 `422`。不满足时返回 `422 validation_failed {field:'photoIds'}`。
   - 下班打卡时传的 `photoIds` 追加到当前进行中的记录上，加上上班时已附的照片后仍不能超过 3 张。记录提交后，不能再通过这些接口增删照片。
   - entry JSON 新增 `photos: {id, mime, sizeBytes}[]`，按附上的顺序；没有照片时为 `[]`。所有返回 entry 的地方都带。`shared/contract.ts` 里暂定为可选字段，后端实现 v1.12 之前现有代码仍能通过类型检查。
   - 查看照片用现有的 `GET /api/files/:id`：只有上传者本人（即记录本人）和管理员能看，其他人返回 `404 not_found`。响应头与现在相同。
   - 数据库迁移 v5 新增表 `time_entry_photos`（见 §1.4）。
6. **展示页链接随时可查**：`share_pages` 保留 `token_hash` 用于查找和鉴权，迁移 v5 新增 `token_enc TEXT NULL`，用 AES-256-GCM 加密保存 token，密钥由现有的 `TOTP_ENC_KEY` 经 HKDF-SHA256 派生（info 为 `share-token-enc-v1`），不新增环境变量，库里不存明文 token。v1.12 之后新建的展示页都写入 `token_enc`；之前建的展示页 `token_enc` 为 `NULL`。
   - 管理端 sharePage JSON（列表项、`PATCH` 响应）新增 `shareUrl: string | null`：解密 `token_enc` 得到 token 后拼成 `<APP_ORIGIN>/s/<token>`，与创建响应的 `url` 相同；`token_enc` 为 `NULL` 时为 `null`，前端提示「历史链接未留存原文，如需查看可新建」。已撤销、已过期的展示页也照常返回 `shareUrl`，能否打开仍由链接状态决定。
   - 创建响应 `{id, token, url, expiresAt}` 不变。读取列表不写审计。
7. **展示页可选展示打卡照片**：迁移 v5 在 `share_pages` 新增 `show_photos INTEGER NOT NULL DEFAULT 0 CHECK (show_photos IN (0, 1))`。`POST /api/share-pages` 和 `PATCH /api/share-pages/:id` 接受可选的 `showPhotos: boolean`，创建时不传默认为 `false`；不是布尔值时返回 `422 validation_failed {field:'showPhotos'}`。管理端 sharePage JSON 新增 `showPhotos: boolean`。`PATCH` 可以改 `showPhotos`，审计 `share.updated` 的 `before`/`after` 包含改动的 `showPhotos`；`share.created` 的 `after` 包含 `showPhotos`。
   - `GET /api/share/:token` 的响应新增 `page.showPhotos: boolean`。`showPhotos` 为 `true` 时，每个 slice 新增 `photos: {id, mime}[]`，为该 slice 所属记录的照片；为 `false` 时不返回 `photos`。照片仍只来自 closed 记录。响应仍然没有任何金额、邮箱、真实用户 ID、备注。
   - 新增 `GET /api/share/:token/photos/:photoId`（匿名，凭展示页 token 访问；路径沿用现有的 `/api/share/:token`，展示页地址仍是 `/s/<token>`）。服务端检查：token 对应的展示页存在、未撤销、未过期，且 `show_photos = 1`；`photoId` 属于该展示页选定成员的一条 `closed` 记录，且该记录按账本时区分天后与展示页的日期区间有交集。全部满足时返回图片内容，响应头 `Content-Type` 为图片类型、`Content-Disposition: inline`、`X-Content-Type-Options: nosniff`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`。任何一项不满足都返回与展示页相同的 `404 not_found`，响应体和响应头相同；撤销或过期后照片立即打不开。这个接口不暴露内部的 `/api/files/:id`。连续 404 计入展示页现有的按 IP 限频。
8. **迁移编号**：v1.11 的迁移是 v4（`users` 加列），v1.12 的迁移是 v5：新增 `time_entry_photos`，`share_pages` 加 `show_photos` 和 `token_enc`，`time_entries.source` 的 CHECK 加上 `'manual'`（SQLite 需要重建该表，数据原样保留）。

**v1.13 变更**（只增不改；分项目：项目管理、项目派遣、按项目打卡和查看工时、展示页按项目筛选；PM 2026-12-18 定，来自 Panda 的要求：打卡要像 worklog 一样选择项目，默认自动选择上次的项目，管理员可以生成、管理、派遣项目给成员，成员只能看到和选择被分配的项目，工时查看页面也是这样，管理员生成的展示页面也要选择项目）：
1. **数据库迁移 v6**（v1.12 的迁移是 v5）：
   - 新表 `projects`：`id TEXT PRIMARY KEY`（ULID）；`name TEXT NOT NULL`（去掉首尾空白后 1–80 个字符，按 Unicode 码点计）；`name_norm TEXT NOT NULL`（由应用计算 `NFKC(trim(name)).toLowerCase()`，规则同 `users.display_name_norm`）；`description TEXT NULL`（最多 300 个字符）；`status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived'))`；`created_by TEXT NOT NULL REFERENCES users(id)`；`created_at TEXT NOT NULL`；`updated_at TEXT NOT NULL`。项目名在**全部**项目里唯一，已归档的也算，按 `name_norm` 比较；重名返回 `409 project_name_taken`。项目不物理删除，只归档。
   - 新表 `project_members`：`project_id TEXT NOT NULL REFERENCES projects(id)`；`user_id TEXT NOT NULL REFERENCES users(id)`；`assigned_by TEXT NOT NULL REFERENCES users(id)`；`assigned_at TEXT NOT NULL`；`PRIMARY KEY (project_id, user_id)`；索引 `(user_id, project_id)`。项目和用户都不物理删除，所以不加 `ON DELETE CASCADE`，与其他表一致。
   - `time_entries` 新增 `project_id TEXT NULL REFERENCES projects(id)`，索引 `(project_id, started_at)`。v1.13 之前的记录 `project_id` 为 `NULL`，数据不变、不丢。现有的文本列 `project` 保留不动，不参与 v1.13 的项目筛选。
   - 新表 `share_page_projects`，与现有的 `share_page_users` 同样的关联表写法：`share_page_id TEXT NOT NULL REFERENCES share_pages(id)`；`project_id TEXT NOT NULL REFERENCES projects(id)`；`sort_order INTEGER NOT NULL`；`PRIMARY KEY (share_page_id, project_id)`。没有行表示不按项目筛选。
2. **管理员项目管理接口**（仅 admin，员工调用返回 `404 not_found`）：
   - `GET /api/admin/projects`：可选 `?status=active|archived|all`，默认 `all`；非法值返回 `422 validation_failed {field:'status'}`。返回 `200 {projects: Project[]}`，先按状态（active 在前）、再按 `name_norm`、再按 `id` 排序。
   - `POST /api/admin/projects`：请求 `{name, description?, memberIds?}`，返回 `201 {project}`。`memberIds` 是创建时同时派遣的成员。
   - `PATCH /api/admin/projects/:id`：请求 `{name?, description?, status?}`，`status` 为 `'active' | 'archived'`，用于归档和恢复；请求体没有任何字段时返回 `422 validation_failed {field:'body'}`；提交的值与当前值全部相同时返回 `200`，不写审计。返回 `200 {project}`。项目不存在返回 `404 not_found`。
   - `PUT /api/admin/projects/:id/members`：请求 `{userIds: string[]}`，用整个列表替换该项目的成员，重复调用结果相同。返回 `200 {project}`。列表与当前成员相同时返回 `200`，不写审计。可以派遣已停用的成员，停用的成员恢复后仍保留派遣。
   - `Project` JSON：`{id, name, description, status, memberIds, createdBy, createdAt, updatedAt}`，`memberIds` 按成员显示名排序。
   - 校验：`name` 去掉首尾空白后不在 1–80 个字符内，或 `description` 超过 300 个字符，或 `memberIds`/`userIds` 不是字符串数组、含不存在的用户 id，返回 `422 validation_failed`，`details.field` 为对应字段。
3. **成员可见的项目和默认项目**：新增 `GET /api/projects`（员工和管理员的 active 会话都能调），返回 `200 {projects: {id, name}[], defaultProjectId: string | null}`。
   - `projects` 是调用者被派遣的、状态为 `active` 的项目，按 `name_norm`、`id` 排序。可选 `?includeArchived=1`：另外返回调用者被派遣过的已归档项目，每项多一个 `status`，供记录页按项目筛选历史记录；默认项目仍只从 active 项目里选。
   - `defaultProjectId`：调用者最近一条非 `void` 记录（按 `started_at`，相同则按 `id`）的 `project_id`，前提是该项目仍为 `active` 且仍派遣给调用者；否则取调用者第一个被派遣的 active 项目的 `id`；调用者没有被派遣任何 active 项目时为 `null`。
   - 管理员打卡时与员工规则相同：只能选派遣给自己的 active 项目；管理员可以把任何项目（包括给自己）派遣给成员。管理员的项目管理、成员工时和展示页接口可以看到全部项目。
4. **打卡和手动补录**：`POST /api/clock/in` 和 `POST /api/time-entries/manual` 的请求体新增 `projectId`。v1.13 起这两个接口必须带 `projectId`；`shared/contract.ts` 里暂定为可选字段，v1.13 实现之前现有代码仍能通过类型检查。
   - 缺少 `projectId` 或不是字符串：`422 validation_failed {field:'projectId'}`。
   - 调用者没有被派遣任何 active 项目，或 `projectId` 对应的项目没有派遣给调用者（包括项目不存在）：`403 project_not_assigned`。
   - 项目已归档：`409 project_archived`。
   - 判断顺序：先按现有规则判断会话、CSRF，再校验 `projectId`，然后是现有的打卡状态和时间校验。
   - `POST /api/clock/out` 不接受 `projectId`，记录保留上班时选的项目。
   - entry JSON 新增 `projectId: string | null` 和 `projectName: string | null`（项目当前的名字，项目改名后跟着变）；所有返回 entry 的地方都带，历史记录两者都为 `null`。`shared/contract.ts` 里暂定为可选字段。
   - 管理员代建和修改工时（`POST /api/admin/time-entries`、`PATCH /api/admin/time-entries/:id`）新增可选 `projectId: string | null`，可以选任何项目，不受派遣限制；`null` 表示不归属任何项目。项目不存在返回 `422 validation_failed {field:'projectId'}`。修改申请的 `proposedDiff` 不增加 `projectId`，员工要改项目由管理员修改。
5. **查看工时和按项目筛选**：
   - `GET /api/time-entries` 和 `GET /api/me/totals` 新增可选 `?projectId=`。员工只能按派遣给自己的项目（包括已归档的）筛选，否则返回 `403 project_not_assigned`。不带 `projectId` 时返回自己的全部记录，包括 `project_id` 为 `NULL` 的历史记录，以及后来被取消派遣的项目的记录，历史工时不会看不到。`projectId=none` 只返回 `project_id` 为 `NULL` 的记录。
   - 管理员用 `GET /api/time-entries`（带或不带 `userId`）、`GET /api/admin/totals` 时，`projectId` 可以是任何项目，也可以是 `none`。
6. **展示页按项目筛选**：
   - `POST /api/share-pages` 和 `PATCH /api/share-pages/:id` 新增可选 `projectIds: string[]`，去重后最多 200 个，保留第一次出现的顺序；含不存在的项目 id 时返回 `422 validation_failed {field:'projectIds'}`。不传或 `[]` 表示不按项目筛选（与现有展示页相同，包含全部项目和 `project_id` 为 `NULL` 的历史记录）。`PATCH` 传 `projectIds` 会替换原来的项目筛选，传 `[]` 取消筛选；与成员和区间不同，项目筛选创建后可以改。
   - 管理端 sharePage JSON 新增 `projectIds: string[]` 和 `projects: {id, name}[]`，按 `sort_order` 排序；不筛选时都为 `[]`。`share.created` 的 `after` 和 `share.updated` 的 `before`/`after` 包含 `projectIds`。
   - 公开展示页 `GET /api/share/:token` 的响应新增 `page.projects: {name}[]`（所选项目的名字，用于页头），每个 slice 新增 `projectName: string | null`。不返回项目 id。`projectIds` 不为空时，只有 `project_id` 在所选项目里的记录计入汇总、slice 和 `GET /api/share/:token/photos/:photoId` 的范围；`project_id` 为 `NULL` 的历史记录不计入。响应仍然没有任何金额、邮箱、真实用户 ID、备注。
7. **审计**：新增 `project.created`（「新建项目」）、`project.updated`（「修改项目」）、`project.archived`（「归档项目」）、`project.restored`（「恢复项目」）、`project.members_updated`（「调整项目成员」），`target_kind` 为 `project`，`target_id` 为项目 id。`before`/`after`：创建为 `after {name, description, memberIds}`；修改为改动的 `name`/`description`；归档和恢复为 `{status}`；调整成员为 `{memberIds}`。`AUDIT_ACTIONS` 从 48 个增加到 53 个。审计日志的 `targetKind` 取值因此增加 `project`。
8. **新错误码**：`403 project_not_assigned`、`409 project_archived`、`409 project_name_taken`。

**v1.15 变更**（注册码 / 重置码的重新生成与删除，账号软删除，码与账号状态联动；PM 2026-12-19 定，来自 Panda 的要求：过期的码应该允许重新生成或删除，并联动账号管理，账号已停用或已删除时要有对应显示和对应操作按钮）：
1. **数据库迁移 v7**（v1.13 的迁移是 v6）：
   - `users.status` 的 CHECK 从 `IN ('active','disabled')` 扩为 `IN ('active','disabled','deleted')`；新增 `deleted_at TEXT NULL`，`status = 'deleted'` 时写入删除时间，其余为 `NULL`。
   - 邮箱唯一：去掉 `email` 上的全表 UNIQUE，改为部分唯一索引 `CREATE UNIQUE INDEX users_email_live ON users(email COLLATE NOCASE) WHERE status <> 'deleted'`。已删除账号的邮箱仍保存在该行里，管理员记录可读；同一个邮箱可以重新注册，新账号是新的一行、新的 id。
   - 显示名唯一：去掉 `display_name_norm` 上的全表 UNIQUE，改为 `CREATE UNIQUE INDEX users_display_name_norm_live ON users(display_name_norm) WHERE status <> 'deleted'`。已删除账号不再占用显示名；未删除的账号（含已停用）之间仍不能重名。`409 display_name_taken` 的判断，以及注册码 `presetDisplayName` 的重名判断，都只看未删除的账号。
   - SQLite 不能直接去掉建表时的列级 UNIQUE，所以迁移 v7 按迁移 v5 重建 `time_entries` 的写法重建 `users`：建新表、复制全部行、删旧表、改名、重建索引 `(role,status)`、`(created_at, id)` 和上面两个部分唯一索引。其他表对 `users(id)` 的外键不变；迁移结束前必须通过 `PRAGMA foreign_key_check`。现有数据不变、不丢。
   - 用户行不物理删除，其他表对用户的引用（工时、报销、展示页、注册码、审计）都保留。
2. **删除账号（软删除）**：新增 `DELETE /api/users/:id`（仅 admin，员工调用返回 `404 not_found`）。路径风格与现有的 `PATCH /api/users/:id` 一致。成功返回 `204`，与现有的 `POST /api/users/:id/mfa/reset`、`POST /api/users/:id/sessions/revoke` 一致。
   - 目标不存在：`404 not_found`。
   - 目标是调用者自己：`409 cannot_delete_self`。管理员不能删除自己。
   - 目标已是 `deleted`：`409 user_deleted`，不写审计。重复删除不作为幂等成功。
   - 删除后会让 active 管理员数变成 0：`409 last_admin`。
   - 判断顺序：会话与权限 → `404 not_found` → `409 cannot_delete_self` → `409 user_deleted` → `409 last_admin`。检查与写入在同一个 `BEGIN IMMEDIATE` 事务内。
   - 副作用（同一事务）：`status = 'deleted'`，`deleted_at` 为当前时间，`updated_at` 同步更新；删除该用户的全部会话行（该用户之后的请求返回 `401 unauthenticated`）；撤销以该用户为目标、仍为 `active` 的重置码（`kind = 'password_reset'`），每撤销一个写一条 `regcode.revoked`（`details.kind = 'password_reset'`，带 `target_user_id`）。
   - 该用户的工时、报销、展示页成员关系和审计日志不动，继续显示该用户的 `displayName`。进行中（open）的打卡、待处理的修改申请和报销与停用时一样保留，由管理员处理。项目派遣关系保留；已删除账号不能登录，所以不影响使用。
   - 写审计 `user.deleted`，`target_kind` 为 `user`，`target_id` 为该用户 id，`before` 为 `{status}`（删除前的状态），`after` 为 `{status:'deleted', deletedAt}`。
3. **已删除账号的限制**：
   - 不能登录：登录和重置密码时按邮箱查找账号，只在 `status <> 'deleted'` 的行里找。已删除账号的邮箱和密码按账号不存在处理，返回与现有登录失败相同的 `401 invalid_credentials`，不透露账号已删除。
   - 不能重新启用或修改：对已删除账号调用 `PATCH /api/users/:id`（包括 `status:'active'`、改角色、改显示名）返回 `409 user_deleted`，不修改任何字段，不写审计。`PATCH` 的 `status` 仍只接受 `'active'` 或 `'disabled'`，不能通过 `PATCH` 把账号设为 `deleted`。
   - 不能签发重置码：对已删除账号调用 `POST /api/users/:id/password-reset-code` 返回 `409 user_deleted`。
   - 对已删除账号调用 `POST /api/users/:id/mfa/reset` 或 `POST /api/users/:id/sessions/revoke` 返回 `409 user_deleted`。
   - 已停用账号的重置码：现有规则不变，`POST /api/users/:id/password-reset-code` 对已停用成员返回 `422 validation_failed {field:'status'}`。因此已停用和已删除的账号都不能签发重置码（PM 2026-12-19 定）。
   - CLI `reset-mfa --email <e>` 按邮箱只找 `status <> 'deleted'` 的账号。
4. **成员列表筛选**：`GET /api/users` 的 `status` 新增取值 `deleted` 和 `all`。
   - 不带 `status`：返回未删除的成员（`active` 和 `disabled`），与现有行为相同，已删除成员不出现在默认列表里。
   - `status=active` 或 `status=disabled`：与现有行为相同。
   - `status=deleted`：只返回已删除成员。
   - `status=all`：返回全部成员，包括已删除成员。
   - 其他值返回 `422 validation_failed {field:'status'}`。`role` 筛选可以和 `status` 同时使用。
   - `UserSummary` 新增 `deletedAt`（UTC ISO-8601，已删除时为删除时间，否则 `null`）；`status` 可为 `'deleted'`。`GET /api/users` 的列表项和 `PATCH /api/users/:id` 的响应都带。`shared/contract.ts` 里 `deletedAt` 暂定为可选字段，v1.15 后端实现之前现有代码仍能通过类型检查。
5. **删除过期或已撤销的码**：新增 `DELETE /api/registration-codes/:id`（仅 admin，员工调用返回 `404 not_found`），注册码和重置码共用，路径风格与撤销接口 `POST /api/registration-codes/:id/revoke` 一致。成功返回 `204`，与撤销接口一致。
   - 只允许删除推导状态为 `expired` 或 `revoked` 的码。
   - 状态为 `active`（要先撤销）或 `used`（保留注册和重置的来源记录）的码返回 `409 code_not_deletable`，不删除，不写审计。
   - 码不存在或已被删除：`404 not_found`。
   - 先写审计 `regcode.deleted`，再删除该行，两者在同一事务内。审计行永久保留。`target_kind` 为 `registration_code`，`target_id` 为码 id；`details.kind` 必填（`signup` / `password_reset`），重置码另写 `target_user_id`；`before` 为 `{kind, status, expiresAt}`，`after` 为 `null`。审计不含明文码和 `code_hash`。
   - 删除只移除列表里的这一行，不影响任何账号。
6. **重新生成**：不新增接口，复用现有的生成接口。
   - 注册码：`POST /api/registration-codes`，前端带原码的 `presetRole`、`presetDisplayName` 和 `note`。
   - 重置码：`POST /api/users/:id/password-reset-code`，`:id` 为原码的 `targetUserId`。
   - 重新生成不会自动删除或撤销原码；原码如果是 `expired` 或 `revoked`，管理员可以另外删除。签发新的重置码时，仍按 v1.3 撤销该用户旧的有效重置码。
   - 注册码的 `presetDisplayName` 如果已被未删除的账号使用，仍返回 `409 display_name_taken`。
   - 重置码的目标账号已删除：`409 user_deleted`；已停用：`422 validation_failed {field:'status'}`（见第 3 项）。
7. **码与账号状态联动**：`GET /api/registration-codes` 的列表项新增以下字段，由服务端联表 `users` 得出：
   - `targetUserStatus: 'active' | 'disabled' | 'deleted' | null`：重置码目标账号（`targetUserId`）的当前状态；注册码为 `null`。
   - `targetUserDisplayName: string | null`：重置码目标账号的当前显示名；注册码为 `null`。
   - `usedByStatus: 'active' | 'disabled' | 'deleted' | null`：用掉这个码的账号（`usedBy`）的当前状态；未使用的码为 `null`。
   - `usedByDisplayName: string | null`：用掉这个码的账号的当前显示名；未使用的码为 `null`。
   - `usedBy` 本身就是使用者的用户 id，前端可以直接跳到成员页或启用该账号，不另加 `usedByUserId`。
   - 这些字段在 `shared/contract.ts` 里暂定为可选字段，v1.15 后端实现之前现有代码仍能通过类型检查。现有的 `targetUserId`、`usedBy` 不变。
   - 前端据此显示：关联账号 `disabled` 时标「账号已停用」，并给「去成员页」「启用账号」；关联账号 `deleted` 时标「账号已删除」。`used` 的注册码，即使关联账号已删除，也只给「重新生成」，不给「删除」（PM 2026-12-19 定）。重置码的关联账号已删除时不给「重新生成」。
8. **审计**：新增 `user.deleted`（「删除账号」）和 `regcode.deleted`（「删除过期码」）。`AUDIT_ACTIONS` 从 53 个增加到 55 个。审计日志的 `targetKind` 取值不变。
9. **新错误码**：`409 cannot_delete_self`、`409 user_deleted`、`409 code_not_deletable`。

## 0. 已定事项与约定

| 项 | 定案 |
|---|---|
| 角色 | `admin` / `employee`；匿名只能经展示链接读 |
| 展示页 | 只显示时长（整数分钟），**没有任何金额字段**；报销、审计日志都不上展示页；不再有 `showAmounts` |
| 管理员 | 管理员可加别的管理员；首个管理员在部署时由 bootstrap 建；**最后一个 active 管理员不能被停用或降级** → `last_admin` |
| 打卡记录 | 默认不可变（clock-out 即锁定）；改动走修改申请，或管理员直接改（写审计） |
| 修改申请 | 状态 `pending` → `approved` / `rejected` / `withdrawn`；员工可撤回未处理的 |
| 审计日志 | 必须有；只有管理员能读；永不上展示页 |
| 时长 | 全部整数分钟 |
| 总计 | 服务端按**账本时区**（默认 `Europe/London`）算好按天汇总再返回；跨午夜拆到两天 |
| 安全 | 全站公网开放，不套 Cloudflare Access；安全全在应用内（见 `8） |

通用约定：
- 前缀 `/api`，JSON UTF-8；写请求必须 `Content-Type: application/json`。
- ID 为 ULID（TEXT，26 字符）；时间为 UTC ISO-8601 固定格式 `YYYY-MM-DDTHH:MM:SSZ`（字典序即时间序）；日期为 `YYYY-MM-DD`。
- 错误统一：`{"error":{"code":"...","message":"中文提示","requestId":"..."}}`，`details` 可选。
- 授权失败对「不是你的资源」一律 `404 not_found`，不用 403，避免泄露存在性。
- 以下三类**不走 404**，各有独立码，前端只按 `code` 分支：
  - 没有会话、会话过期或被撤销：`401 unauthenticated`，前端跳登录页。
  - 会话是 `mfa_pending` 或 `enroll_required` 时调了其他接口：`403 mfa_required`，`details:{state:'mfa_pending'|'enroll_required'}`，前端跳二步验证页或绑定页。
  - CSRF 校验失败（token 不对或缺失、`Origin` 不对）：`403 csrf_invalid`。前端只在收到这个码时重新拉 `/api/me` 再重试一次。
  - 判断顺序：先 401，再 csrf_invalid，再 mfa_required，最后才是资源和角色检查（404 或 403 self_approval_forbidden）。
- 删除最后一种二步方式另用 `409 mfa_last_method`，不和 `403 mfa_required` 混用。
- **v1.3**：管理员专用接口（Role 列为 admin 的接口），员工的 active 会话调用一律返回 `404 not_found`，与资源不存在相同，不泄露接口存在性。
- **v1.3**：未预期的服务端错误返回 `500 internal_error`，错误体仍是统一格式 `{"error":{"code":"internal_error","message":"服务器出错了，请稍后再试","requestId":"..."}}`，**不带**堆栈、SQL、文件路径或任何内部信息；详细错误只写进服务端日志（已脱敏）。
- SQLite：WAL，`foreign_keys=ON`，`busy_timeout`；金额只存整数最小单位。

## 1. 实体与表

### 1.1 `users`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK，ULID |
| email | TEXT | NOT NULL，UNIQUE COLLATE NOCASE；只用于登录，**绝不出现在展示页** |
| display_name | TEXT | NOT NULL，1–60 字；展示页只用它 |
| display_name_norm | TEXT | **v1.1 新增**。NOT NULL，= `lower(trim(display_name))`**（v1.2 修正：由应用计算 `NFKC(trim(display_name)).toLowerCase()`，即 JS `String.prototype.normalize('NFKC')` 后再 `toLowerCase()`；不用 SQLite 的 `lower()`，它只处理 ASCII）**，由应用在每次写入 display_name 时同步写入；UNIQUE 索引。显示名在**全部**用户里唯一，**已停用的也算**：展示页的成员创建后不可改，停用的人仍会出现在旧展示页上，名字被别人复用的话甲方分不清是谁 |
| role | TEXT | NOT NULL，CHECK IN ('admin','employee') |
| status | TEXT | NOT NULL，CHECK IN ('active','disabled')，默认 active |
| password_hash | TEXT | NOT NULL，argon2id 编码串 |
| timezone | TEXT | NOT NULL，IANA 名，默认 `Europe/London`；仅用于该用户界面显示 |
| mfa_required | INTEGER | NOT NULL，0/1；admin 恒为 1（由应用保证，CHECK (role<>'admin' OR mfa_required=1)） |
| created_at / updated_at | TEXT | NOT NULL |
| created_via_code_id | TEXT | FK registration_codes.id，可空（bootstrap 也走注册码，故通常非空） |
| session_timeout_hours | INTEGER | **v1.11 新增**（迁移 v4）。可空，CHECK (`session_timeout_hours IS NULL OR (session_timeout_hours >= 1 AND session_timeout_hours <= 720)`)；NULL 表示用角色默认值。个人登录状态超时时长，单位小时（见 v1.11 第 3 项） |
| locale | TEXT | **v1.11 新增**（迁移 v4）。NOT NULL，默认 `'auto'`，CHECK IN (`'auto', 'zh-CN', 'zh-HK', 'en-GB', 'hi'`)。个人界面语言（见 v1.11 第 4 项） |
索引：UNIQUE(email)；**v1.1 新增** UNIQUE(display_name_norm)；(role,status)（查最后管理员）。**不做物理删除**，只停用。

### 1.2 `sessions`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id_hash | TEXT | PK，session token 的 SHA-256；token 为 256 位随机，只在 cookie 里 |
| user_id | TEXT | NOT NULL FK |
| state | TEXT | CHECK IN ('mfa_pending','enroll_required','active')：密码过了但二步未过 / 管理员尚未绑二步 / 完整会话 |
| created_at, last_seen_at | TEXT | NOT NULL；last_seen 每分钟最多更新一次 |
| idle_expires_at, absolute_expires_at | TEXT | NOT NULL；到期即失效 |
| revoked_at | TEXT | 可空 |
| ip, user_agent | TEXT | 仅用于会话列表和审计 |
索引：(user_id) WHERE revoked_at IS NULL；(absolute_expires_at) 供清理。

### 1.3 `registration_codes`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| code_hash | TEXT | NOT NULL UNIQUE，SHA-256(规范化后的明文)；**不存明文** |
| kind | TEXT | CHECK IN ('signup','password_reset')，默认 signup |
| target_user_id | TEXT | FK users.id；仅 password_reset 用，signup 为空 |
| preset_role | TEXT | 可空，admin/employee；空则按 employee |
| preset_display_name | TEXT | 可空；**v1.1**：填写时须在全部用户（含已停用）里按 trim 后不区分大小写不重名，否则 `409 display_name_taken` |
| note | TEXT | 管理员备注，≤200 字 |
| expires_at | TEXT | NOT NULL，默认创建后 72h，最长 30 天 |
| created_by, created_at | TEXT | NOT NULL（bootstrap 为 NULL + audit actor 'cli'） |
| used_at, used_by | TEXT | 兑换后写入；used_by FK users.id |
| revoked_at, revoked_by | TEXT | 可空 |
状态由列推导：`active`（未用、未撤、未过期）/ `used` / `revoked` / `expired`。索引：UNIQUE(code_hash)；(expires_at)。

### 1.4 `time_entries`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| user_id | TEXT | NOT NULL FK |
| started_at | TEXT | NOT NULL，UTC，**精确到分钟**（秒截断为 00） |
| ended_at | TEXT | 可空（open 时为空），UTC，精确到分钟；CHECK (ended_at IS NULL OR ended_at > started_at) |
| duration_minutes | INTEGER | closed 时 = (ended-started) 分钟；open 为 NULL；CHECK >0 |
| project | TEXT | 可空，≤80 字 |
| project_id | TEXT | **v1.13 新增**（迁移 v6）。可空，FK projects.id；v1.13 之前的记录为 NULL。索引 (project_id, started_at) |
| note | TEXT | 可空，≤500 字；**不上展示页** |
| status | TEXT | CHECK IN ('open','closed','void')；closed 即「已提交」，员工不可改 |
| source | TEXT | CHECK IN ('clock','admin')：员工打卡 / 管理员代建 | **v1.12**：增加 'manual'，员工或管理员手动补录的一段过去的工时（见 v1.12 第 2、4 项） |
| version | INTEGER | NOT NULL 默认 1，每次改动 +1（修改申请据此判过期） |
| created_at, updated_at | TEXT | NOT NULL |
索引：**UNIQUE(user_id) WHERE status='open'**（同一人最多一条进行中）；(user_id, started_at)；(started_at)。同一用户的 open/closed 记录不得时间重叠，由事务内检查保证 → `entry_overlap`。**v1.4**：只有 open 和 closed 参与，void 不参与；重叠规则见 §5.3。
为什么截到分钟：时长是整数分钟，各天拆分后的分钟数之和恒等于总分钟数。

**v1.12 新增** `time_entry_photos`（迁移 v5）：`time_entry_id` TEXT NOT NULL FK time_entries.id；`file_id` TEXT NOT NULL UNIQUE FK files.id（一个文件最多附在一条记录上）；`sort_order` INTEGER NOT NULL（附上的顺序）；`created_at` TEXT NOT NULL；PK(`time_entry_id, file_id`)。每条记录最多 3 张，由应用保证。照片文件存在 `files` 表，规则同收据。

### 1.5 `reimbursements`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| user_id | TEXT | NOT NULL FK |
| amount_minor | INTEGER | NOT NULL，CHECK >0 且 ≤ 100000000（最小单位，如便士） |
| currency | TEXT | NOT NULL，ISO 4217 三位大写，默认 GBP |
| expense_date | TEXT | NOT NULL，`YYYY-MM-DD`，员工自填的消费日 |
| description | TEXT | NOT NULL，≤300 字 |
| receipt_file_id | TEXT | FK files.id，可空 |
| category | TEXT | **v1.5**：NOT NULL，CHECK IN ('transport','meals','lodging','supplies','other') |
| status | TEXT | CHECK IN ('submitted','approved','rejected','void')；提交即锁定。**v1.4**：增加 `void`（批准 `op:'void'` 修改申请的结果） |
| decided_by, decided_at, decision_note | TEXT | 可空 |
| version | INTEGER | 同上 |
| created_at, updated_at | TEXT | NOT NULL |
索引：(user_id, created_at)；(status)。**报销数据不进任何展示页接口。**

### 1.6 `files`（收据与打卡照片，单个 ≤50 MiB，v2.4 扩容，见 `9 与文末 v2.4 增补）
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| owner_user_id | TEXT | NOT NULL FK |
| sha256 | TEXT | NOT NULL |
| mime | TEXT | 按魔数 / ISO-BMFF `ftyp` 判断，不信客户端；v2.4 允许 8 种图片（`image/jpeg`、`image/png`、`image/webp`、`image/heic`、`image/heif`、`image/avif`、`image/gif`、`image/bmp`）及 `application/pdf`（禁 SVG） |
| size_bytes | INTEGER | NOT NULL，≤ 默认 50 MiB（52,428,800 字节；v2.4 由 5 MiB 提升） |
| storage_key | TEXT | NOT NULL，磁盘相对路径（目录在 web 根之外）。**v1.4**：形如 `files/<ULID>`，不带扩展名，也**绝不**使用客户端提供的文件名 |
| created_at | TEXT | NOT NULL |
**v1.4**：文件存放在环境变量 `FILES_DIR` 指定的目录，默认是数据库文件所在目录下的 `files` 目录；该目录在 web 根之外，文件权限 `0600`。

### 1.7 `change_requests`
| 列 | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| requester_id | TEXT | NOT NULL FK |
| target_kind | TEXT | CHECK IN ('time_entry','reimbursement') |
| target_id | TEXT | NOT NULL（多态，应用层校验归属） |
| op | TEXT | CHECK IN ('update','void')；void = 申请作废该条 |
| proposed_diff | TEXT | JSON；op=update 时必填，只含要改的字段（白名单见 `5.5）；void 时为 `{}` |
| base_version | INTEGER | NOT NULL，提交时目标的 version |
| reason | TEXT | NOT NULL，1–500 字 |
| status | TEXT | CHECK IN ('pending','approved','rejected','withdrawn') |
| reviewer_id | TEXT | FK users.id；approved/rejected 时必填 |
| review_note | TEXT | rejected 时必填 |
| applied_before, applied_after | TEXT | JSON；approved 时必填，记录目标改前/改后 |
| created_at, decided_at | TEXT | decided_at 在任何终态时写入 |
索引：**UNIQUE(target_kind, target_id) WHERE status='pending'**（同一目标同时只能有一条待处理）；(requester_id, created_at)；(status, created_at)。

### 1.8 `share_pages` 与 `share_page_users`
| 列（share_pages） | 类型 | 约束/说明 |
|---|---|---|
| id | TEXT | PK |
| token_hash | TEXT | NOT NULL UNIQUE，SHA-256(token)；token = 32 字节随机 base64url（256 位），**明文只在创建响应里出现一次** | **v1.12**：v1.12 之后新建的展示页另存加密的 token，管理员之后可以随时查看链接（见下一行 `token_enc`） |
| title | TEXT | NOT NULL，≤80 字 |
| range_start, range_end | TEXT | NOT NULL，账本时区的本地日期，**含首尾**；CHECK start<=end，跨度 ≤366 天 |
| expires_at | TEXT | 可空；默认创建后 30 天，管理员可显式选「永不过期」 |
| revoked_at, revoked_by | TEXT | 可空 |
| created_by, created_at | TEXT | NOT NULL |
| last_accessed_at, access_count | TEXT / INTEGER | 命中次数（限频写，每分钟最多一次），管理员看甲方有没有打开过 |
| show_photos | INTEGER | **v1.12 新增**（迁移 v5）。NOT NULL，默认 0，CHECK IN (0, 1)。是否在展示页上展示打卡照片，默认不展示 |
| token_enc | TEXT | **v1.12 新增**（迁移 v5）。可空；用 AES-256-GCM 加密的 token，密钥由 `TOTP_ENC_KEY` 经 HKDF-SHA256 派生。v1.12 之前建的展示页为 NULL |
`share_page_users`：(share_page_id FK, user_id FK, sort_order INTEGER)，PK(share_page_id,user_id)。展示页创建后**选人和区间不可改**（要改就新建 + 撤销旧的）；只允许改 title、expires_at。

**v1.13 新增** `projects`、`project_members`、`share_page_projects`（迁移 v6），列定义见 v1.13 第 1 项。

### 1.9 认证相关表
**`user_totp`**：user_id PK/FK；secret_enc（AES-256-GCM 加密，密钥 `TOTP_ENC_KEY`）；confirmed_at（空=尚在绑定中）；last_used_step INTEGER（防同一码重放）。
**`webauthn_credentials`**：id PK；user_id FK；credential_id BLOB UNIQUE；public_key BLOB；sign_count INTEGER；transports TEXT；name TEXT（用户起的名字）；created_at；last_used_at；revoked_at。
**`recovery_codes`**：id PK；user_id FK；code_hash（SHA-256，码本身 80 位随机，足够高熵）；used_at；created_at。一次生成 10 个，明文只显示一次；重新生成会作废旧的全部。
**`auth_challenges`**：id PK；user_id；purpose（'webauthn_register'/'webauthn_auth'）；challenge；expires_at（5 分钟）；consumed_at。一次性。
**`auth_throttle`**：key TEXT PK（如 `login:ip:<ip>`、`login:acct:<sha256(规范化email)>`、`code:ip:<ip>`、`mfa:user:<id>`、`share:ip:<ip>`）；fail_count；window_start；locked_until。**未知账号也计数**，所以锁定与否不泄露账号是否存在。IPv6 按 /64 归一。
**`idempotency_keys`**：(user_id, endpoint, key) PK；request_hash；status_code；response_json；created_at；保留 24 小时。
**`settings`**：key PK / value；目前只有 `ledger_timezone`（默认 `Europe/London`）。一个部署 = 一本账；时区是账本级设置，改动写审计，结果即时对所有汇总生效（汇总不落库，按需计算）。

### 1.10 `audit_log`（只追加）
| 列 | 类型 | 说明 |
|---|---|---|
| id | TEXT | PK，ULID（按时间有序） |
| at | TEXT | NOT NULL，UTC |
| actor_user_id | TEXT | 可空（未登录失败、CLI 为 NULL） |
| actor_kind | TEXT | CHECK IN ('user','cli','system','anonymous') |
| action | TEXT | NOT NULL，见下表 |
| target_kind, target_id | TEXT | 可空 |
| before, after | TEXT | JSON，可空；改工时、改角色等必须带 |
| meta | TEXT | JSON：reason、requestId、change_request_id 等 |
| ip, user_agent | TEXT | 可空 |
约束：触发器 `BEFORE UPDATE/DELETE → RAISE(ABORT)`，应用层也无更新/删除接口。索引：(at)、(actor_user_id, at)、(target_kind, target_id, at)、(action, at)。**永不记录**：密码、token、注册码明文、TOTP 密钥、恢复码明文；登录失败只记 `sha256(规范化 email)`，不记输入原文。
必记事件：

| 类别 | action |
|---|---|
| 登录 | `auth.login.success`、`auth.login.failure`、`auth.lockout`、`auth.mfa.success/failure`、`auth.logout`、`auth.logout_all`、`auth.password_changed` |
| 二步验证 | `mfa.totp.enrolled/removed`、`mfa.passkey.added/removed`、`mfa.recovery.used/regenerated`、`mfa.reset_by_admin`（管理员重置他人二步，`details` 带 `target_user_id`，同时写 `user.sessions_revoked`） |
| 成员 | `user.created`（注册兑换）、`user.role_changed`、`user.disabled/enabled`、`user.sessions_revoked` |
| 注册码 / 重置码 | `regcode.created`、`regcode.revoked`、`regcode.redeemed`、`regcode.failed`（限频后合并计数）；`details.kind` 必填（`signup` / `password_reset`），重置码另写 `target_user_id`；生成、使用、撤销重置码分别对应 `regcode.created/redeemed/revoked`（`kind=password_reset`），撤销走同一个 `POST /api/registration-codes/:id/revoke`；重置成功另写 `user.password_reset` |
| 工时 | `time_entry.admin_created/admin_edited/voided`（before/after 必填）、`time_entry.clock_in/out`（可选，量大可只留表本身） |
| 工时（**v1.10**） | `time_entry.self_voided`（自助撤销自己的记录，before/after 必填） |
| 申请 | `change_request.created/withdrawn/approved/rejected`（approved 带 applied_before/after） |
| 报销 | `reimbursement.submitted/approved/rejected/admin_edited` |
| 展示链接 | `share.created`、`share.revoked`、`share.updated` |
| 展示链接（**v2.2**） | `share.deleted`（删除展示页，`target_kind` 为 `share_page`，`target_id` 为展示页 id） |
| 设置 | `settings.ledger_timezone_changed` |
| 个人偏好（**v1.11**） | `user.session_timeout_changed`、`user.locale_changed`（`target_kind` 为 `user`，`target_id` 为调用者自己的 id） |
| 工时（**v1.12**） | `time_entry.manual_created`（手动补录一段过去的工时，`after` 为新记录快照） |
| 项目（**v1.13**） | `project.created`、`project.updated`、`project.archived`、`project.restored`、`project.members_updated`（`target_kind` 为 `project`，`target_id` 为项目 id） |

**v1.6**：`settings.ledger_timezone_changed` 的 `before`/`after` 为 `{ledgerTimezone}` 的旧值和新值（规范化后的名字）；新值和当前值相同时不写。该 action 加入 v1.5 第 12 项的 `action` 枚举和 `AUDIT_ACTIONS`。**v1.7（B1）**：这一形状不变。**v1.7（B2）**：`POST /api/users/:id/mfa/reset` 的目标本来没有任何二步时，不写 `mfa.reset_by_admin`（见 §5.2）。**v1.8**：`settings.ledger_timezone_changed` 的 `target_kind` 为 `settings`，`target_id` 为 `ledger_timezone`；审计日志的 `targetKind` 取值因此包括 `settings`。命令行 `reset-mfa`（`actor_kind = cli`）的审计规则与 HTTP 的 B2 相同：目标本来没有任何二步时不写 `mfa.reset_by_admin`；`user.sessions_revoked` 只在实际撤销了至少一个会话时写，一个会话都没有撤销时不写。**v1.9**：`share.created`、`share.updated`、`share.revoked` 加入 v1.5 第 12 项的 `action` 枚举和 `AUDIT_ACTIONS`，共 44 个；它们的 `target_kind` 为 `share_page`，`target_id` 为展示页 id。审计行不包含 token。

**v1.5**：修改申请的审计行（`change_request.created/withdrawn/approved/rejected`）挂在目标记录上：`target_kind` 和 `target_id` 是那条工时记录或报销（`time_entry` 或 `reimbursement`），不是修改申请本身；修改申请的 id 写在 `meta.change_request_id` 里。这样按 `targetKind`/`targetId` 查审计日志时，一条记录的历史（包括针对它的修改申请）是完整的。

## 2. 注册码与注册引导

**生成**：管理员 `POST /api/registration-codes`。明文 = 30 个 Crockford base32 字符（150 位随机，CSPRNG），展示为每 5 位一组用 `-` 分隔；输入时忽略大小写、连字符、空格，并把 I/L→1、O→0 规范化。库里只存 `SHA-256(规范化明文)`；**明文只在创建响应里出现一次**，丢了只能撤销重发。

**兑换（原子）**：在一个 `BEGIN IMMEDIATE` 事务里依次：
1. `UPDATE registration_codes SET used_at=now WHERE code_hash=? AND kind='signup' AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now`；影响行数必须为 1，否则回滚并返回 `invalid_code`；
2. 插入 `users`（角色取 preset_role，显示名取用户填的、预设仅作默认）；
3. 回填 `used_by`；写审计 `regcode.redeemed`、`user.created`。
任一步失败整体回滚，码不会被白白烧掉（例如 `409 email_taken`）。**v1.1**：显示名重名同样整体回滚，返回 `409 display_name_taken`，码不被消耗；兑换时会再次检查显示名是否重名。未知、已用、已撤、已过期**统一** `400 invalid_code`，不区分。
**限频**：兑换和预检都算「失败」；每 IP 10 次失败 → 锁 15 分钟（`429 too_many_attempts`）；另外必须过 Turnstile。**v1.1**：注册码和重置码的预检、兑换共用同一按 IP 的计数；429 带 `Retry-After` 和 `details.retryAfterSeconds`。

**引导流程（三步）**：
| 步骤 | 前端页 | 接口 |
|---|---|---|
| 1 输码 | 注册码输入 | `POST /api/auth/register/check`（只校验，不消耗，返回预设角色和显示名；**v1.1** 另返回 `kind`） |
| 2 设账号和密码（管理员紧接着绑二步） | 邮箱、显示名、密码、时区；管理员再进「绑定 TOTP 或通行密钥 + 保存恢复码」，**不可跳过** | `POST /api/auth/register`；管理员得到 `enroll_required` 会话，只能调绑定接口 |
| 3 第一次打卡 | 打卡页引导 | `POST /api/clock/in`；`GET /api/me` 的 `onboarding` 字段驱动进度 |
员工二步为可选，可在设置里随时开启。

**Bootstrap（首个管理员）**：服务器上执行 CLI `bootstrap-admin --email <e>`，仅当库里没有 active 管理员时可用：生成一枚 `preset_role=admin`、24 小时有效的注册码，**打印一次**；之后走上面的正常引导（设密码 + 绑二步）。没有 HTTP 入口，不在环境变量或仓库里放初始密码。管理员全部丢失二步时，用 CLI `reset-mfa --email <e>` 恢复（审计 actor_kind='cli'）。

**忘记密码**：无邮件通道，管理员生成 `kind=password_reset` 的一次性码（`POST /api/users/:id/password-reset-code`），用户在 `POST /api/auth/password/reset` 兑换；成功后撤销该用户所有会话，下次登录照常过二步。

**v1.3**：密码重置码默认 **24 小时**有效，`expiresInHours` 最长 **72** 小时。为同一用户签发新的重置码时，先撤销该用户旧的、仍有效的重置码；每撤销一个写一条审计 `regcode.revoked`，`details.kind=password_reset`，带 `target_user_id`。因此同一用户同一时刻最多只有一个有效的重置码。

## 3. 认证

| 项 | 规则 |
|---|---|
| 密码哈希 | argon2id，m=64 MiB、t=3、p=1（参数写进编码串，可平滑升级）；登录成功且参数落后时重哈希 |
| 密码策略 | 12–128 字符，不限制字符类别；拒绝常见弱密码表和与 email 相同；`422 weak_password` |
| 防枚举 | 账号不存在也跑一次 argon2 校验（假哈希）；账号不存在 / 密码错 / 账号已停用都返回同一个 `401 invalid_credentials` |
| 会话 token | 256 位随机，库里只存 SHA-256；cookie 名 `__Host-sid`：`HttpOnly; Secure; SameSite=Lax; Path=/`，不设 Domain |
| 会话时长 | 管理员 **12 小时空闲 / 7 天绝对**；员工 7 天空闲 / 30 天绝对（PM 已同意）；`mfa_pending` / `enroll_required` 状态 10 分钟过期 |
| CSRF | ①所有非 GET 请求必须带 `X-CSRF-Token`（= HMAC-SHA256(`CSRF_HMAC_KEY`, 会话id)，由 `GET /api/me` 或登录响应给出）；②校验 `Origin` 必须等于 `APP_ORIGIN`，缺失则拒绝；③只接受 `application/json`（**v1.4**：唯一例外是 `POST /api/files`，它接受 `multipart/form-data`，这个例外**只**放宽第 ③ 条的 JSON Content-Type 规则，第 ① 条的 `X-CSRF-Token` 和第 ② 条的 `Origin` 校验仍然必须通过）。登录/注册等无会话的写接口用 ②③ + Turnstile |
| 登出 | `POST /api/auth/logout` 撤销当前会话并清 cookie；`POST /api/auth/logout-all` 撤销该用户**所有**会话（含当前）；改密码、被停用、被重置二步时同样撤销（改密码时保留当前） |
| 会话 token 轮换 | **v1.3**：会话每次升级为 `active` 都换发新的会话 token：`mfa_pending→active`（TOTP、恢复码或通行密钥验证通过）和 `enroll_required→active`（绑定第一种二步方式）都换。服务端在同一行会话上替换 `id_hash`，旧 token 立即失效，并通过 `Set-Cookie` 下发新 token；响应里的 `csrfToken` 是按新 token 计算的。防会话固定 |
| 登录流程 | 密码对 → 若用户已有二步：会话 `mfa_pending`，返回可用方式；若是管理员且未绑：`enroll_required`；否则直接 `active`。`mfa_pending` 会话只能调二步验证接口 |
| 二步 | TOTP 或 passkey 二选一即可；恢复码是兜底。管理员必须至少一种，**不能删除最后一种**（`409 mfa_last_method`） |

### 3.1 TOTP
RFC 6238，SHA-1、6 位、30 秒、容差 ±1 步；密钥 160 位，`TOTP_ENC_KEY` 加密入库；同一步长的码只能用一次（`last_used_step`）。
绑定：`POST /api/auth/totp/enroll` → 返回 `secret` 和 `otpauthUri`（二维码由前端本地生成，不引第三方）；`POST /api/auth/totp/confirm` {code} → 置 confirmed_at，若这是第一种二步则同时返回 10 个恢复码（明文仅此一次）。
登录验证：`POST /api/auth/mfa/totp` {code}；恢复码：`POST /api/auth/mfa/recovery` {code}（用掉即作废）。
移除：`DELETE /api/auth/totp` 需当前密码。**v1.3**：当前密码放在 JSON body `{currentPassword}` 里（`Content-Type: application/json`，照常带 CSRF）。管理员重置他人二步：`POST /api/users/:id/mfa/reset`（撤销其会话，下次登录进 `enroll_required`，写审计）。**v1.7**：清除的内容和员工的情况见 §5.2 的 v1.7 说明；目标本来没有任何二步时不写审计。

### 3.2 Passkey（WebAuthn，一期做，作为第二因素）
`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN` 由环境变量配置；挑战存 `auth_challenges`（5 分钟、一次性）；`userVerification: required`；校验 `sign_count` 与 origin/rpId；凭据可命名、可撤销；换域名会使 passkey 失效，所以主机名要在上线前定。
| 动作 | 接口 |
|---|---|
| 注册新 passkey | `POST /api/auth/webauthn/register/options` → `POST /api/auth/webauthn/register/verify` |
| 登录时验证 | `POST /api/auth/webauthn/authenticate/options` → `POST /api/auth/webauthn/authenticate/verify`（需 `mfa_pending` 会话） |
| 列表 / 删除 | `GET /api/auth/webauthn/credentials`、`DELETE /api/auth/webauthn/credentials/:id` |
| 恢复码 | `POST /api/auth/recovery-codes/regenerate`（需当前密码 + 一次有效二步）|

**v1.3 新增** WebAuthn 与恢复码接口的请求和响应结构：
- `POST /api/auth/webauthn/register/options`：请求 `{}`；响应是 WebAuthn 标准的 `PublicKeyCredentialCreationOptions` JSON（由 `@simplewebauthn/server` 生成的格式，二进制字段为 base64url）。
- `POST /api/auth/webauthn/register/verify`：请求 `{response, name?}`。`response` 是浏览器返回的注册凭据 JSON（`RegistrationResponseJSON`）；`name` 可选，≤60 字，可为 `null`，是用户给这把通行密钥起的名字。响应见 §5.1。
- `POST /api/auth/webauthn/authenticate/options`：请求 `{}`；响应是 WebAuthn 标准的 `PublicKeyCredentialRequestOptions` JSON。登录二步时需 `mfa_pending` 会话；**v1.3** 重新生成恢复码时，`active` 会话也可以调它来取得挑战。
- `POST /api/auth/webauthn/authenticate/verify`：请求 `{response}`，`response` 是浏览器返回的断言 JSON（`AuthenticationResponseJSON`）；需 `mfa_pending` 会话。响应同 §5.1 的二步验证：`{state:'active', csrfToken}`。
- `GET /api/auth/webauthn/credentials`：`{items:[{id, name, transports, createdAt, lastUsedAt}], nextCursor:null}`。`id` 是凭据行 id；`name` 可为 `null`；`transports` 是字符串数组，没有时为 `[]`；`lastUsedAt` 可为 `null`。只列未撤销的凭据，按 `created_at DESC, id DESC` 排序；不分页，`nextCursor` 恒为 `null`。
- `POST /api/auth/recovery-codes/regenerate`：请求 `{currentPassword, totpCode}` 或 `{currentPassword, webauthnResponse}`，二者必须且只能给一个，否则 `422 validation_failed`。需 `active` 会话。响应 `{recoveryCodes: string[]}`（10 个，明文仅此一次，旧恢复码全部作废）。走通行密钥时，先用 active 会话调 `authenticate/options` 取得挑战，再把断言放进 `webauthnResponse`。

## 4. 权限矩阵

● 可以　○ 仅自己的　— 不可以　◐ 仅链接选定范围的只读

| 动作 | admin | employee | 匿名（展示链接） |
|---|---|---|---|
| 查看自己的打卡 / 报销 / 申请 | ● | ○ | — |
| 查看全部成员的打卡 / 报销 / 申请 | ● | — | — |
| 打卡 clock in/out | ●（自己） | ●（自己） | — |
| 创建报销 | ●（自己） | ●（自己，提交后不可改） | — |
| 直接修改 / 代建 / 作废 工时 | ●（必须填原因，写审计） | — | — |
| 直接修改报销 | ●（写审计） | — | — |
| 发起修改申请 | —（直接改即可） | ○ | — |
| 撤回修改申请 | — | ○（仅 pending） | — |
| 批准 / 驳回修改申请、审批报销 | ●（不能批自己的 → `self_approval_forbidden`） | — | — |
| 成员：加（发码）、改角色、停用/启用 | ● | — | — |
| 查看成员列表 | ●（全部） | ○（只有自己）→ **v1.3 改为 —**（见下） | — |
| 注册码：生成 / 查看 / 撤销 | ● | — | — |
| 展示页：创建 / 查看列表 / 改标题和过期 / 撤销 | ● | — | — |
| 展示页：删除（**v2.2**） | ● | — | — |
| 读展示页内容 | — | — | ◐（只读，仅时长） |
| 读审计日志 | ● | — | — |
| 管理自己的二步 / 会话 / 密码 | ● | ● | — |
| 重置他人二步 / 撤销他人会话 | ● | — | — |
| 改账本时区 | ● | — | — |
| 汇总（自己） | ● | ○ | — |
| 汇总（任意成员） | ● | — | — |

**v1.3**：「查看成员列表」改为仅管理员；员工调 `GET /api/users` 返回 `404`，员工看自己的资料走 `GET /api/me`（PM 2026-12-13 定）。

规则：员工的所有查询由服务端在仓储层强制带 `WHERE user_id = :actor`；管理员接口统一挂 `requireRole('admin')`；两者之外的判断（如目标是否属于自己）在每个 handler 内做，**不依赖前端隐藏按钮**。

## 5. REST API

通用：`Role` 列里「会话」= 任意 active 会话；「—」= 无需会话。非 GET 均需 CSRF（见 `3）。分页见 `5.7。

### 5.1 认证（M1）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| GET /api/config | — | — | `{turnstileSiteKey, appName}`（只放公开值）；**v2.0**：可含 `appDownloadUrl`；**v2.1 增补**：可含 `harmonyDownloadUrl` 和 `ubuntuDownloadUrl`（见文末「安装包下载地址」） |
| POST /api/auth/register/check | — | `{code, turnstileToken}` | `{presetRole, presetDisplayName}`；`invalid_code`、`turnstile_failed`、`too_many_attempts`。**v1.1**：响应增加 `kind: 'signup'|'password_reset'`；`presetRole`、`presetDisplayName` 只在 `kind='signup'` 时出现（`password_reset` 时省略，不返回 null）。本接口接受两种码；两种码的未知、已用、已撤、已过期仍统一 `400 invalid_code`，不区分；两种码的失败计入同一个按 IP 的限频。`kind` 只有持有效码的人才能看到 |
| POST /api/auth/register | — | `{code, email, displayName, password, timezone, turnstileToken}` | `201 {user, session:{state}, csrfToken}`（**v1.2**：`user` = `{id,email,displayName,role,timezone}`，与 `GET /api/me` 的 `user` 相同）；`400 invalid_code`、`409 email_taken`、`422 weak_password`、`422 validation_failed`；**v1.1** `409 display_name_taken` |
| POST /api/auth/login | — | `{email, password, turnstileToken}` | `{state:'active'|'mfa_pending'|'enroll_required', methods:['totp','webauthn','recovery'], csrfToken}`；`invalid_credentials`、`turnstile_failed`、`too_many_attempts` |
| POST /api/auth/mfa/totp、/mfa/recovery | mfa_pending | `{code}` | `{state:'active', csrfToken}`；`invalid_mfa_code`、`too_many_attempts` |
| POST /api/auth/webauthn/authenticate/options、/verify | mfa_pending | WebAuthn 标准结构 | 同上。**v1.3**：请求和响应结构见 §3.2；`options` 在重新生成恢复码时也允许 `active` 会话 |
| POST /api/auth/totp/enroll、/confirm；webauthn/register/*；GET/DELETE credentials；DELETE /api/auth/totp | 会话（含 enroll_required） | 见 `3.1–3.2 | `409 mfa_last_method`（想删最后一种）。**v1.2**：`POST /api/auth/totp/confirm` 成功返回 `200 {confirmedAt, recoveryCodes: string[] | null}`；只有 TOTP 是该用户第一种二步方式时，`recoveryCodes` 才非 null（10 个恢复码，明文仅此一次），否则为 `null`。管理员在 `enroll_required` 状态下 confirm 成功后，会话转为 `active`。**v1.2**：`POST /api/auth/webauthn/register/verify` 成功返回 `200 {id, createdAt, recoveryCodes: string[] | null}`；只有这次绑定的通行密钥是该用户第一种二步方式时，`recoveryCodes` 才非 null（10 个恢复码，明文仅此一次），否则为 `null`；会话处于 `enroll_required` 时，verify 成功后转为 `active`。**v1.3**：`POST /api/auth/totp/confirm` 和 `POST /api/auth/webauthn/register/verify` 成功响应**总是**带 `csrfToken`：会话由 `enroll_required` 升级为 `active` 时，会话 token 换新，`csrfToken` 是按新 token 计算的；会话本来就是 `active` 时，token 不变，`csrfToken` 是当前的。`DELETE /api/auth/totp` 的 body 为 `{currentPassword}` |
| POST /api/auth/logout、/logout-all | 会话 | — | `204` |
| POST /api/auth/password | 会话 | `{currentPassword, newPassword}` | `204`，撤销其他会话 |
| POST /api/auth/password/reset | — | `{code, newPassword, turnstileToken}` | `204`；`invalid_code` |
| GET /api/auth/session | 会话（`mfa_pending`、`enroll_required`、`active`） | — | **v1.3 新增**。`{state:'mfa_pending'|'enroll_required'|'active', methods, csrfToken}`。`methods` 在 `mfa_pending` 时是可用的二步方式（同登录响应），其他状态为 `[]`。不含任何用户资料。没有会话、会话过期或被撤销：`401 unauthenticated`。用途：刷新页面后恢复登录进度（包括 CSRF token）。GET 不需要 CSRF |
| GET /api/me | 会话 | — | **v1.3 说明**：仍只接受 `active` 会话，`mfa_pending` / `enroll_required` 继续返回 `403 mfa_required`。`{user:{id,email,displayName,role,timezone}, csrfToken, mfa:{required,enrolled,methods}, onboarding:{mfaDone, hasClockedIn}, ledgerTimezone}`。**v1.11**：响应增加 `preferences:{sessionTimeoutHours, locale}`（见 v1.11 第 5 项） |
| PATCH /api/me | 会话 | `{displayName?, timezone?}` | 更新后的 user；**v1.1** `409 display_name_taken` |
| PATCH /api/me/preferences（**v1.11**） | 会话（员工或管理员，只能改自己的） | `{sessionTimeoutHours?: number, locale?}`（`sessionTimeoutHours` 可为 `null`） | `200 {preferences}`，`preferences` = `{sessionTimeoutHours, locale}`；`422 validation_failed`（见 v1.11 第 5 项） |

### 5.2 成员与注册码（M1）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| GET /api/users | admin | `?status=&role=&limit=&cursor=` | `{items:[{id,email,displayName,role,status,mfaEnrolled,createdAt}], nextCursor}`。**v1.7**：列表项是 `UserSummary`，增加 `hasOpenEntry`。**v1.3**：仅管理员；员工调用返回 `404 not_found`，员工看自己的资料走 `GET /api/me` |
| PATCH /api/users/:id | admin | `{role?, status?, displayName?}` | 用户对象（**v1.7**：即修改后的 `UserSummary`）；**`409 last_admin`**：此操作会让 active 管理员数变成 0（包括停用或降级自己）；检查与写入在同一 `BEGIN IMMEDIATE` 事务内；**v1.1** `409 display_name_taken` |
| POST /api/users/:id/mfa/reset、/sessions/revoke | admin | — | `204` |
| POST /api/users/:id/password-reset-code | admin | `{expiresInHours?}` | `201 {code, expiresAt}`（明文一次）。**v1.3**：默认 24 小时，最长 72 小时；签发时撤销该用户旧的有效重置码，每个写 `regcode.revoked` |
| POST /api/registration-codes | admin | `{presetRole?, presetDisplayName?, expiresInHours?(默认72,≤720), note?}` | `201 {id, code, expiresAt}`，**code 仅此一次**；**v1.1** 给了 `presetDisplayName` 且与任一用户（含已停用）的显示名重复 → `409 display_name_taken` |
| GET /api/registration-codes | admin | `?status=active|used|expired|revoked` | 列表（无明文，无 hash）。**v1.2**：`{items:[registrationCode], nextCursor}`，列表项见下 |
| POST /api/registration-codes/:id/revoke | admin | — | `204`；已用的 `409 code_not_active` |

**v1.6 新增（M3 成员管理）**：
- `GET /api/users`：`status` 只能是 `active` 或 `disabled`，`role` 只能是 `admin` 或 `employee`，否则返回 `422 validation_failed`，`details.field` 为 `status` 或 `role`。不加搜索参数，也不加 `GET /api/users/:id` 详情接口。
- `PATCH /api/users/:id`：请求体里 `role`、`status`、`displayName` 都没有时，返回 `422 validation_failed {field:'body'}`。提交的值和当前值全部相同时返回 `200`，不写审计，也不撤销会话。
- 改角色会撤销该用户的全部会话（`user.sessions_revoked`，`meta.reason = 'role_changed'`），并同步 `mfa_required`：升为 admin 时置为 1。升为 admin 的用户如果没有二步，下次登录进入 `enroll_required`，必须先绑定二步。
- 停用会撤销该用户的全部会话（`user.sessions_revoked`，`meta.reason = 'disabled'`）；启用不会恢复旧会话，用户重新登录即可。
- 管理员可以停用或降级自己，由 `409 last_admin` 保证至少保留一个 active 管理员。
- 成员没有版本号，`PATCH /api/users/:id` 不接受 `expectedVersion`；两个管理员同时修改同一成员时，后写覆盖先写。
- 停用不会关闭该成员进行中（open）的打卡，也不会改变其待处理的修改申请和报销，管理员仍可审批；由管理员决定是否直接修改或作废。管理员可以给停用成员代建工时。
- `POST /api/users/:id/password-reset-code`：目标成员已停用时，返回 `422 validation_failed {field:'status'}`。
- `POST /api/users/:id/mfa/reset` 和 `POST /api/users/:id/sessions/revoke` 可以对调用者自己使用，结果是自己被登出。
- `GET /api/registration-codes` 增加可选参数 `kind`，取值 `signup` 或 `password_reset`，只返回该类型的码；可以和 `status` 同时使用；其他值返回 `422 validation_failed {field:'kind'}`。撤销已撤销、已用或已过期的码返回 `409 code_not_active`。

**v1.7 新增（M3 成员管理，PM 2026-12-13 定）**：
- `UserSummary` = `{id, email, displayName, role, status, mfaEnrolled, createdAt, hasOpenEntry}`。`hasOpenEntry` 是必填的布尔值，该成员当前有一条进行中的打卡（`time_entries.status='open'`，即 `ended_at` 为空且未作废）时为 `true`，否则为 `false`。`GET /api/users` 的每个列表项和 `PATCH /api/users/:id` 的响应都是 `UserSummary`。
- `PATCH /api/users/:id` 成功返回 `200`，响应体是修改后的 `UserSummary`，包括提交的值和当前值全部相同、没有写审计的情况。
- `PATCH /api/users/:id`：目标成员当前已停用，且请求里的 `role` 与当前 `role` 不同时，返回 `422 validation_failed {field:'status'}`，不修改任何字段，也不写审计。同一个请求里同时把 `status` 改为 `active` 并改 `role` 时，目标在修改前仍是停用状态，同样返回这个 `422`；要先恢复，再改角色。请求里的 `role` 与当前相同时不算改角色，照常处理。
- `POST /api/users/:id/mfa/reset`：清除目标用户的 TOTP 验证器、全部通行密钥（标记撤销）和全部恢复码，并撤销该用户的全部会话，返回 `204`。目标是管理员时，`mfa_required` 为 1，下次登录进入 `enroll_required`，必须先绑定二步。目标是员工时，员工的二步是可选的（§11 第 4 项），下次登录按 §3 的登录流程直接进入 `active`，不要求绑定，员工可以之后自己再绑定。
- `POST /api/users/:id/mfa/reset`：目标本来没有任何二步（没有 TOTP、没有未撤销的通行密钥、没有恢复码）时，仍返回 `204`，仍撤销该用户的全部会话，但不写 `mfa.reset_by_admin` 审计行；这次确实撤销了至少一个会话时写 `user.sessions_revoked`，一个会话都没有撤销时不写 `user.sessions_revoked`。目标原有任何一种二步时，照常写 `mfa.reset_by_admin`。
- 对自己的操作：管理员对自己调用 `POST /api/users/:id/mfa/reset`、`POST /api/users/:id/sessions/revoke`，或用 `PATCH /api/users/:id` 停用自己时，服务端先完成写入并返回成功响应（前两个是 `204`，停用是 `200` 和修改后的 `UserSummary`），该管理员的会话（包括当前会话）在响应之后失效；调用者的下一个请求返回 `401 unauthenticated`。

**v1.8 新增（PM 2026-12-13 定）**：
- `POST /api/users/:id/sessions/revoke`：实际撤销了至少一个会话时，返回 `204`，照常写 `user.sessions_revoked`。如果目标用户没有有效、未过期的会话，因而没有实际撤销任何会话，仍返回 `204`，但不写 `user.sessions_revoked` 审计行。

**v1.2 新增** registrationCode JSON（列表项）：`{id, kind, status, targetUserId, presetRole, presetDisplayName, note, expiresAt, createdBy, createdAt, usedAt, usedBy, revokedAt, revokedBy}`。
- `kind`：`'signup' | 'password_reset'`；`targetUserId` 仅重置码非 null。
- `status`：由列推导，`'active' | 'used' | 'revoked' | 'expired'`（见 §1.3）。
- `createdBy` 在 bootstrap 生成的码上为 null。其余可空列未写入时为 `null`。
- **不含**明文码和 `code_hash`。

### 5.3 打卡（M2）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/clock/in | 会话 | Header `Idempotency-Key`（必填）；`{project?, note?}`（**v1.12**：另可带 `at?`、`photoIds?`；**v1.13**：另带 `projectId`） | `201 {entry, serverNow}`；`409 already_clocked_in`（`details:{entryId, startedAt}`） |
| POST /api/clock/out | 会话 | Header `Idempotency-Key`；`{note?}`（仅当 note 为空时写入）（**v1.12**：另可带 `at?`、`photoIds?`） | `200 {entry, serverNow}`（已 closed，含 duration_minutes；**v1.4**：下班使该记录 `version+1`，所以在 open 记录上发起、下班前未处理的修改申请，批准时会得到 `409 target_changed`）；`409 not_clocked_in`；**`409 entry_too_short`**：截断到分钟后 `ended_at <= started_at`（不满 1 分钟），open 记录保留不动，`details:{entryId, startedAt}`，前端提示「不到 1 分钟，没有记录」 |
| GET /api/clock/status | 会话 | — | `{open: entry|null, serverNow}` |
| GET /api/time-entries | 会话 | `?userId=(仅admin)&from=&to=&status=&limit=&cursor=`（**v1.13**：另可带 `projectId`） | `{items:[entry], nextCursor}`；日期区间见 `7。**v1.5**：管理员不带 `userId` 时返回全部用户的记录；员工不带 `userId` 时只返回自己的记录，带自己的 `userId` 可以，带别人的 `userId` 返回 `404 not_found` |
| GET /api/time-entries/:id | 会话 | — | entry（别人的 → `404`） |
| POST /api/time-entries/:id/self-void（**v1.10**） | 会话（员工或管理员，只能撤销自己的） | `{expectedVersion}` | `200` entry（`status` 为 `void`，`version+1`）；错误见下面 v1.10 第 2 项 |
| POST /api/time-entries/manual（**v1.12**） | 会话（员工或管理员，只给自己补录） | Header `Idempotency-Key`（必填）；`{startedAt, endedAt, note?, photoIds?}`（**v1.13**：另带 `projectId`） | `201 {entry, serverNow}`（`closed`，`source` 为 `manual`）；错误见 v1.12 第 3、5 项 |
时间一律用**服务器时间**，客户端不能传打卡时刻；秒截断到分钟。`serverNow` 是服务器当前 UTC 时间（ISO 8601，精确到毫秒，不截断），只用于前端算手机时钟偏差、显示进行中的计时，不参与计费或落库。`409` 的打卡错误体里 `details` 也带 `serverNow`。截断后不满 1 分钟的下班返回 `409 entry_too_short`，不写库，绝不让 `CHECK ended_at > started_at` 冒成 500。管理员直接新建或修改、修改申请的 `proposedDiff` 里给出的 `endedAt <= startedAt`，一律在校验层返回 `422 validation_failed`（`field: endedAt`），批准时再校验一次。

测试（M2 必须有）：
- 09:00:10 上班、09:00:50 下班 → `409 entry_too_short`，open 记录仍在，再次下班于 09:01:05 → `200`，`duration_minutes = 1`。
- 同一 `Idempotency-Key` 重放 `entry_too_short` 的请求返回同样的 409，不产生记录。
- 管理员 PATCH 使 `endedAt = startedAt` → `422`，库里记录不变。
**幂等**：`Idempotency-Key` 为客户端生成的 UUID（**v1.4**：格式要求是 1–128 个字符，只含 `[A-Za-z0-9_-]`，UUID 满足；缺失或格式不符一律 `400 idempotency_key_required`；请求体哈希按规范化后的 JSON 计算）。相同 (user, endpoint, key) 且请求体相同 → 返回第一次的响应，加头 `Idempotent-Replay: true`；key 相同但请求体不同 → `422 idempotency_key_reuse`；缺失 → `400 idempotency_key_required`；只缓存 2xx，保留 24 小时。状态冲突（`already_clocked_in` / `not_clocked_in`）不缓存，因为是业务状态，不是网络重试。
**忘记下班**：员工先 clock-out（时间不对）再发修改申请；open 记录也可以被申请修改（diff 里给 `endedAt`）；服务端**不会自动关闭** open 记录。

`entry` JSON：`{id, userId, startedAt, endedAt, durationMinutes, project, note, status, source, version, createdAt, updatedAt}`。

**v1.12 新增**：entry 增加 `photos: {id, mime, sizeBytes}[]`，见 v1.12 第 5 项。

**v1.1 新增**：entry 增加 `latestChangeRequest: {id, status, updatedAt} | null`，即针对这条记录（`target_kind='time_entry'`）的最近一条修改申请，任何状态（`pending` / `approved` / `rejected` / `withdrawn`）都算；没有则为 `null`。`updatedAt` = 该申请的 `decided_at`，尚未处理（pending）时为 `created_at`；「最近」按申请的 `created_at` 取，相同则按 `id` 取大者。列表（`GET /api/time-entries`）、详情（`GET /api/time-entries/:id`），以及所有返回 entry 的地方（clock in/out、`clock/status` 的 `open`、管理员新建和修改）都带。

**v1.1 新增**：`409 entry_overlap` 的错误体 `details` 增加 `conflicting: {id, startedAt, endedAt}`，即与之冲突的那条记录；冲突记录必属同一用户，不会泄露别人的数据。适用于管理员新建、管理员修改和修改申请批准。

**v1.4 新增（G2、D1、D2、D7）**：
- 重叠按半开区间 `[startedAt, endedAt)` 判断，首尾相接（一条的结束等于另一条的开始）**不算**重叠。进行中（open）的记录按 `[startedAt, +∞)` 算。
- 管理员新建、管理员修改，以及修改申请 `proposedDiff` 里的 `startedAt`、`endedAt`，都必须 ≤ 服务器当前分钟（秒截断后比较），否则 `422 validation_failed`，`details.field` 为 `startedAt` 或 `endedAt`；批准修改申请时再校验一次。所以上班和下班用的服务器时间不会与任何已存记录重叠，打卡接口没有 `entry_overlap`。
- 冲突记录是 open 时，`details.conflicting.endedAt` 为 `null`；其余情况同 v1.1，冲突记录必属同一用户。这是 v1.4 对 v1.1 字段类型的唯一改动（见 v1.4 变更第 2 条）。
- **v1.5**：上述时间校验的 `422 validation_failed` 在 `details.field` 之外增加 `details.reason`：给出的 `endedAt <= startedAt` → `details.reason = 'before_start'`（`details.field = 'endedAt'`，同上文）；`startedAt` 或 `endedAt` 晚于服务器当前分钟 → `details.reason = 'after_now'`。如果同一个值两条都违反，先报 `after_now`。适用于管理员新建、管理员修改和修改申请的 `proposedDiff`，批准修改申请时的再次校验也一样。下班接口的 `409 entry_too_short` 不是 `422`，不带 `reason`。
- `GET /api/time-entries` 默认不含 `void` 记录（员工和管理员一样），显式带 `?status=void` 才列出；记录的所有者仍可以按 id 读取自己的 void 记录。
- 列表接口的 `from`、`to` 各自可选；只有两个都给时才检查 `400 range_invalid`。

**v1.10 新增（自助撤销打卡）**：
- `POST /api/time-entries/:id/self-void`：员工和管理员都能调，需要 active 会话和 CSRF。请求体 `{expectedVersion: number}`，必填，为正整数；缺失或不是正整数返回 `422 validation_failed {field:'expectedVersion'}`。不需要 `reason`，不使用 `Idempotency-Key`。
- 所有权：只能撤销自己的记录。记录不存在或属于别人，返回 `404 not_found`。管理员也可以对自己的记录调用；管理员作废任何人的记录仍可用 `POST /api/admin/time-entries/:id/void`。
- 可以撤销的记录：(a) `status='open'` 的进行中记录，没有时间限制；(b) `status='closed'` 的记录，且服务器当前时刻减 `endedAt` 不超过 15 分钟，正好 15 分钟算在内。按服务器时间判断，不看客户端时间。
- closed 记录超过 15 分钟：v1.10 原返回 `409 void_window_expired`；**v2.5 起取消 15 分钟窗口限制**，普通成员可随时作废本人未归档项目、无 pending 修改申请的 `closed` 记录（见 v2.5 §3）。
- 记录上有 pending 的修改申请：返回 `409 change_request_pending`（沿用现有错误码），记录不变。
- `expectedVersion` 与记录当前的 `version` 不同：返回 `409 version_conflict`，记录不变。
- 记录已经是 `void`：返回 `422 validation_failed`，`details.field = 'status'`，与管理员作废已作废记录相同。重复调用因此不会再写审计。
- 判断顺序：404（不存在或别人的）→ 422（请求体不合法）→ 已是 void 的 422 → `version_conflict` → pending 申请的 409 → 超过 15 分钟的 409 → 成功。
- 成功：记录置为 `status='void'`，`version+1`，不物理删除，不再参与汇总和重叠检查（同其他 void 记录）。撤销进行中的记录后，该用户没有进行中的记录，可以重新上班打卡。返回 `200` 和作废后的 entry（含 `latestChangeRequest`）。
- 审计：写一条 `time_entry.self_voided`，`target_kind` 为 `time_entry`，`target_id` 为记录 id，`before`/`after` 为作废前、后的记录快照（与 `time_entry.voided` 相同），不写 `meta.reason`。
- 限频：不新增限频。
- 列表：`GET /api/time-entries` 默认不含 void 记录的规则不变。

**v1.10 新增（管理员的个人记录）**：`GET /api/time-entries` 和 `GET /api/time-entries/:id` 对管理员开放，规则不变：管理员不带 `userId` 时返回全部用户的记录，所以管理员看自己的记录时带自己的 `userId`。管理员改、作废自己的记录仍用 §5.6 的管理员接口。

### 5.4 报销与收据（M2）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/reimbursements | 会话 | `{amountMinor, currency, expenseDate, description, receiptFileId?}`（**v1.5**：另加必填的 `category`） | `201 {reimbursement}`，status=submitted，之后只读 |
| GET /api/reimbursements | 会话 | `?userId=(仅admin)&status=&limit=&cursor=` | `{items, nextCursor}`。**v1.5**：员工不带 `userId` 时只返回自己的报销，带自己的 `userId` 可以，带别人的 `userId` 返回 `404 not_found` |
| GET /api/reimbursements/:id | 会话 | — | 同上 |
| POST /api/files | 会话 | `multipart/form-data`，**v1.4**：恰好一个名为 `file` 的文件 part，没有其他 part | `201 {id, mime, sizeBytes}`；`413 file_too_large`、`415 unsupported_file_type`；**v1.4** 缺少或多出 part → `422 validation_failed {field:'file'}` |
| GET /api/files/:id | 会话（本人或 admin） | — | 二进制，`Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`；**v1.4**：下载文件名固定为 `receipt-<id>.<ext>`（`<ext>` 由已存的类型决定：jpg、png、webp、heic、heif、avif、gif、bmp、pdf；v2.4 扩展） |
reimbursement JSON：`{id,userId,amountMinor,currency,expenseDate,description,receiptFileId,status,decidedBy,decidedAt,decisionNote,version,createdAt}`。

**v1.5 新增**：
- reimbursement JSON 增加 `category: 'transport' | 'meals' | 'lodging' | 'supplies' | 'other'`（中文：`transport` 交通、`meals` 餐饮、`lodging` 住宿、`supplies` 办公用品、`other` 其他）。`POST /api/reimbursements` 必填 `category`，响应里不为空；缺失或不在枚举内返回 `422 validation_failed {field:'category'}`。所有返回报销的接口都带 `category`。
- reimbursement JSON 增加 `receipt: {mime, sizeBytes} | null`，即所附收据文件的类型和大小；`receiptFileId` 为 `null` 时 `receipt` 为 `null`。`mime` 是 `image/jpeg`、`image/png`、`image/webp`、`application/pdf` 之一；`sizeBytes` 是字节数。客户端提供的文件名仍然不存储、不返回。所有返回报销的接口都带 `receipt`。

**v1.2 新增**：reimbursement 增加 `latestChangeRequest: {id, status, updatedAt} | null`，即针对这条报销（`target_kind='reimbursement'`）的最近一条修改申请，任何状态都算；语义与 v1.1 的 entry 完全相同：没有则为 `null`；`updatedAt` = 该申请的 `decided_at`，pending 时为 `created_at`；「最近」按申请的 `created_at` 取，相同则按 `id` 取大者。列表（`GET /api/reimbursements`）、详情（`GET /api/reimbursements/:id`）、`POST /api/reimbursements`、`PATCH /api/admin/reimbursements/:id`、`POST /api/admin/reimbursements/:id/decision` 都带。报销自身的 `status`（`submitted/approved/rejected`）是管理员对报销的审批结果，与 `latestChangeRequest.status` 是两回事。

**v1.4 新增（G1、G3、D5、D9）**：
- `POST /api/files`：单个文件最大 50 MiB（52,428,800 字节；v2.4 由 5 MiB 提升），超过返回 `413 file_too_large`；类型由文件内容（魔数 / ISO-BMFF `ftyp`）判断，不信客户端的 `Content-Type` 和文件名，允许 jpeg、png、webp、heic、heif、avif、gif、bmp、pdf（禁 SVG），其他返回 `415 unsupported_file_type`；缺少 `file` part 或带了多余的 part 返回 `422 validation_failed`，`details.field` 为 `file`。存储的文件名**绝不**使用客户端提供的名字。
- `receiptFileId` 必须是报销所有者自己上传的文件，否则 `422 validation_failed {field:'receiptFileId'}`。
- `expenseDate` 必须是真实存在的日历日期（`YYYY-MM-DD`）；不检查是否在未来，未来日期允许。
- `GET /api/reimbursements` 默认不含 `void` 的报销（员工和管理员一样），显式带 `?status=void` 才列出；所有者仍可以按 id 读取。

**v1.2 新增**：`GET /api/reimbursements/:id` 返回 reimbursement 本身（不是列表结构）；`PATCH /api/admin/reimbursements/:id` 和 `POST /api/admin/reimbursements/:id/decision` 的 `200` 返回修改或审批后的 reimbursement。

**v1.10 新增（管理员的个人报销）**：`POST /api/reimbursements`、`GET /api/reimbursements`、`GET /api/reimbursements/:id` 和 `POST /api/files` 对管理员开放，后端不用改。管理员提交的报销归管理员自己，规则与员工相同；管理员批准或驳回自己的报销仍返回 `403 self_approval_forbidden`。管理员对自己的报销发起修改申请仍然不行（`POST /api/change-requests` 对管理员返回 `404 not_found`）。

### 5.5 修改申请（M2）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/change-requests | employee | `{targetKind, targetId, op:'update'|'void', proposedDiff, reason}` | `201 {changeRequest}`；`409 change_request_pending`；目标不是自己的 → `404`；**v1.4** 管理员调用 → `404 not_found`；目标已是 void → `422 validation_failed {field:'targetId'}` |
| GET /api/change-requests | 会话 | `?status=&targetKind=&targetId=&requesterId=(仅admin)&limit=&cursor=` | 员工只看到自己的。**v1.5**：员工带自己的 `requesterId` 可以，带别人的 `requesterId` 返回 `404 not_found` |
| GET /api/change-requests/:id | 会话 | — | 含 `proposedDiff`、`appliedBefore`、`appliedAfter` |
| POST /api/change-requests/:id/withdraw | employee（申请人） | — | `200`；`409 change_request_not_pending` |
| POST /api/change-requests/:id/approve | admin | `{note?}` | `200`；`409 target_changed`、`409 change_request_not_pending`、`403 self_approval_forbidden`；**v1.1** 应用 diff 后与同一用户其他记录重叠 → `409 entry_overlap`，`details.conflicting:{id, startedAt, endedAt}`，申请保持 pending |
| POST /api/change-requests/:id/reject | admin | `{note}`（必填） | `200`；`409 change_request_not_pending`；**v1.5**：驳回本人的修改申请 → `403 self_approval_forbidden` |

**v1.2 新增** changeRequest JSON：`{id, requesterId, targetKind, targetId, op, proposedDiff, baseVersion, reason, status, reviewerId, reviewNote, appliedBefore, appliedAfter, createdAt, decidedAt}`。
- `targetKind`：`'time_entry' | 'reimbursement'`；`op`：`'update' | 'void'`；`status`：`'pending' | 'approved' | 'rejected' | 'withdrawn'`。
- `proposedDiff`、`appliedBefore`、`appliedAfter` 是 JSON **对象**（不是字符串）；`op='void'` 时 `proposedDiff` 为 `{}`；`appliedBefore`/`appliedAfter` 仅 approved 时非 null。
- `reviewerId` 即审批的管理员（approved/rejected 时非 null）；`reviewNote` 是审批备注（rejected 时非 null）。未写入的可空字段为 `null`。
- 创建、列表项、详情，以及撤回、批准、驳回的 `200` 都返回 changeRequest；列表为 `{items:[changeRequest], nextCursor}`。
- **v1.5**：所有返回单个修改申请的成功响应都包装为 `{changeRequest}`：创建返回 `201 {changeRequest}`；详情（`GET /api/change-requests/:id`）、撤回、批准、驳回返回 `200 {changeRequest}`。列表仍为 `{items:[changeRequest], nextCursor}`，列表项是 changeRequest 本身。
- **v1.5**：管理员批准或驳回本人的修改申请（申请的 `requesterId` 是调用者自己），都返回 `403 self_approval_forbidden`。因此只有一个管理员时，他自己的修改申请没有人能审批。
- **v1.5**：reimbursement 的 `proposedDiff` 白名单增加 `category`，规则同创建（必须在枚举内，不能为 `null`），否则 `422 validation_failed {field:'category'}`。

`proposedDiff` 字段白名单：time_entry →`startedAt, endedAt, project, note`；reimbursement →`amountMinor, currency, expenseDate, description, receiptFileId`（**v1.5**：加 `category`）。其他字段 → `422 validation_failed`。diff 必须至少改动一个值，且按直接修改相同的规则校验（区间、重叠、金额范围）。

**v1.4 新增（G1、D3、D4）**：
- 管理员不发起修改申请，调 `POST /api/change-requests` 返回 `404 not_found`。撤回只看 `requester_id`，不看申请人当前的角色。
- 目标已是 `void`（工时记录或报销）时发起申请，返回 `422 validation_failed {field:'targetId'}`；所有者仍可以按 id 读取 void 的记录。
- 批准 `op:'void'` 的申请：工时记录置为 `void`（同直接作废）；报销置为 `status='void'`；两者都 `version+1`，写 `applied_before`/`applied_after` 和审计。
- **v1.4**：批准一条修改申请时，如果它的目标（工时记录或报销）已经是 `void`，返回 `409 target_changed`。目标被作废时 `version` 已经增加，因此这沿用现有的 `baseVersion` 版本检查逻辑。

### 5.6 管理员审阅与直接修改（M2；`GET/PATCH /api/admin/settings` 属 M3）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/admin/time-entries | admin | `{userId, startedAt, endedAt, project?, note?, reason}` | `201 entry`（source=admin）；`409 entry_overlap`（**v1.1** 带 `details.conflicting`）|
| PATCH /api/admin/time-entries/:id | admin | `{startedAt?, endedAt?, project?, note?, reason, expectedVersion?}` | `200 entry`；写审计 before/after；`409 entry_overlap`（**v1.1** 带 `details.conflicting`）、`409 version_conflict` |
| POST /api/admin/time-entries/:id/void | admin | `{reason}` | `200`，status=void，不参与汇总 |
| PATCH /api/admin/reimbursements/:id | admin | 同 `5.5 白名单 + `reason`（**v1.5**：白名单含 `category`，可以修改） | `200`，写审计 |
| POST /api/admin/reimbursements/:id/decision | admin | `{decision:'approved'|'rejected', note?}` | `200`；**v1.5**：批准或驳回自己的报销 → `403 self_approval_forbidden` |
| GET /api/admin/audit-log | admin | `?actorUserId=&action=&targetKind=&targetId=&from=&to=&limit=&cursor=` | `{items:[auditRow], nextCursor}`，按时间倒序 |
| GET /api/admin/totals | admin | `?userIds=a,b&from=&to=`（**v1.13**：另可带 `projectId`） | `totals` 结构（`6`），含真实 userId |
| GET /api/admin/settings、PATCH | admin | `{ledgerTimezone}` | IANA 校验，写审计（**v1.4**：M3） |
| GET /api/me/totals | 会话 | `?from=&to=`（**v1.13**：另可带 `projectId`） | 只含自己的 `totals` |
| GET /api/admin/projects（**v1.13**） | admin | `?status=active|archived|all`（默认 all） | `200 {projects}` |
| POST /api/admin/projects（**v1.13**） | admin | `{name, description?, memberIds?}` | `201 {project}`；`409 project_name_taken` |
| PATCH /api/admin/projects/:id（**v1.13**） | admin | `{name?, description?, status?}` | `200 {project}`；`404`、`409 project_name_taken` |
| PUT /api/admin/projects/:id/members（**v1.13**） | admin | `{userIds}` | `200 {project}`；`404` |
| GET /api/projects（**v1.13**） | 会话 | `?includeArchived=1`（可选） | `200 {projects, defaultProjectId}` |

**v1.6 新增（M3 账本时区设置）**：
- `GET /api/admin/settings` 返回 `200 {ledgerTimezone}`。`PATCH /api/admin/settings` 请求 `{ledgerTimezone}`，成功返回 `200 {ledgerTimezone}`，值是规范化后的名字。两个接口都只允许 admin，员工调用返回 `404 not_found`。
- `ledgerTimezone` 缺失、不是字符串、为空、超过 64 个字符，或不是下面规则接受的时区名时，返回 `422 validation_failed {field:'ledgerTimezone'}`。
- `GET /api/admin/settings/timezones`（仅 admin，员工调用返回 `404 not_found`）返回 `200 {timezones: string[]}`，内容是服务端 `Intl.supportedValuesOf('timeZone')` 的列表，顺序与该函数返回的顺序相同。前端的时区下拉只用这个列表，不用浏览器自己的列表。
- 接受和规范化规则（PM 2026-12-13 定）：
  1. 先检查输入是否包含 `/`。不含 `/` 的输入（例如 `EST`、`CET`、`GB`、`UTC`、`GMT`）一律拒绝，返回 `422 validation_failed {field:'ledgerTimezone'}`，不再交给 ICU 解析。
  2. 输入必须能被服务端的 `Intl.DateTimeFormat` 识别为时区，否则拒绝。
  3. 规范名 = `new Intl.DateTimeFormat('en', {timeZone: 输入}).resolvedOptions().timeZone`。规范名必须在服务端 `Intl.supportedValuesOf('timeZone')` 列表中，否则拒绝。存储和返回这个规范名。
  4. 因此固定偏移被拒绝：`+01:00`、`-05:00` 解析后仍是自身，`Etc/GMT-1`、`Etc/GMT+5` 解析后仍是自身，这些结果都不在列表中。`UTC`、`GMT` 不含 `/`，按第 1 步拒绝；`Etc/UTC` 解析为 `UTC`，不在列表中，按第 3 步拒绝。
  5. 在 Node 24（ICU 78.3，tz 2026e）上验证：列表有 418 项，每一项都包含 `/`，每一项解析后都等于自身；列表里用的是旧名，例如 `Europe/Kiev`、`Asia/Calcutta`，没有 `Europe/Kyiv`、`Asia/Kolkata`，也没有 `UTC` 和任何 `Etc/*`。别名解析到列表中的代表名：`Europe/Kyiv` → `Europe/Kiev`，`Asia/Kolkata` → `Asia/Calcutta`，`US/Eastern` → `America/New_York`，`Asia/Kathmandu` → `Asia/Katmandu`；大小写不敏感，`europe/kiev` → `Europe/Kiev`。不含 `/` 的缩写即使 ICU 认识也按第 1 步拒绝，例如 `EST`（ICU 会解析为 `America/Panama`）、`GB`（ICU 会解析为 `Europe/London`）。
  6. 存下来的名字以服务端 ICU 为准：列表里用的是旧名，例如 `Europe/Kiev`、`Asia/Calcutta`，这些旧名原样存储和返回，不换成 `Europe/Kyiv`、`Asia/Kolkata`。城市显示名（例如把 `Europe/Kiev` 显示成 Kyiv）只由前端处理，不改变存下来的值。
  7. 列表内容取决于服务端 ICU 和 tz 数据的版本，升级后可能变化；已存的值不会自动改写。
- 新值规范化后与当前值相同时（包括传入的是别名的情况）算没变，返回 `200`，不写审计。
- 值改变时写审计 `settings.ledger_timezone_changed`，`before`/`after` 为 `{ledgerTimezone}` 的旧值和新值。
- 改时区追溯全部历史：所有历史记录的每日和每周汇总都按新时区重新划分；工时列表和审计日志的 `from`/`to` 边界、`GET /api/me` 的 `ledgerTimezone`、M4 展示页的汇总都按当前 `ledgerTimezone` 计算。汇总不落库、按需计算，没有缓存。
- 改时区不改变任何错误码和 `details` 字段；`details.conflicting` 里的时间仍是 UTC。
- `GET /api/admin/totals` 省略 `userIds` 时统计全部用户，包括已停用的用户；显式给出已停用用户的 id 也接受。`GET /api/time-entries` 管理员不带 `userId` 时也包含已停用用户的记录。

**v1.4 新增（G2、D8）**：
- 管理员新建、修改、作废工时和修改报销时，`reason` 必填，1–500 个字符；管理员新建、修改的 `startedAt`、`endedAt` 受 §5.3 的「不得晚于当前分钟」规则约束。
- **v1.5**：管理员新建、修改工时时，时间校验的 `422 validation_failed` 带 `details.reason`（`'before_start'` 或 `'after_now'`），规则见 §5.3 的 v1.5 说明。
- `POST /api/admin/reimbursements/:id/decision` 可以重复做：已经 approved 或 rejected 的报销可以再次审批；每次决定都写审计，并使 `version+1`。
- **v1.5**：`POST /api/admin/reimbursements/:id/decision` 中，管理员审批自己的报销（报销的 `userId` 是调用者自己）时，`decision` 为 `approved` 或 `rejected` 都返回 `403 self_approval_forbidden`。因此只有一个管理员时，他自己的报销没有人能审批。
- **v1.5**：`PATCH /api/admin/time-entries/:id` 和 `PATCH /api/admin/reimbursements/:id` 的请求体里如果没有任何可改字段（工时：`startedAt`、`endedAt`、`project`、`note`；报销：§5.5 白名单里的字段），只有 `reason`（以及工时的 `expectedVersion`），返回 `422 validation_failed`，`details.field = 'body'`。与 §5.5 修改申请的规则（diff 必须至少改动一个值）一致：如果带上来的可改字段与当前值比较后都没变，也算空 PATCH，返回同样的 `422 validation_failed {field:'body'}`，目标不变，不写审计行。如果至少有一个字段的值真的变了，只更新真正变了的字段，审计的 before/after 也只记录这些字段。
- **v1.5**：`GET /api/admin/totals` 的 `userIds` 里有不存在的用户 id 时，返回 `422 validation_failed`，`details.field = 'userIds'`；省略 `userIds` 表示统计全部用户。
- **v1.5**：`GET /api/admin/totals` 的 `userIds` 最多 200 个 id（按逗号拆分、去掉空白并去重后计数）；超过 200 个返回 `422 validation_failed`，`details.field = 'userIds'`。给了 `userIds` 但去掉空白后为空（例如 `?userIds=`）时，也返回同样的 `422 validation_failed`，`details.field = 'userIds'`。
- **v1.4**：管理员修改或作废已经是 `void` 的工时记录或报销（`PATCH /api/admin/time-entries/:id`、`POST /api/admin/time-entries/:id/void`、`PATCH /api/admin/reimbursements/:id`、`POST /api/admin/reimbursements/:id/decision`），返回 `422 validation_failed`，`details.field = 'status'`。

**v1.2 新增** auditRow JSON：`{id, at, actorUserId, actorKind, action, targetKind, targetId, before, after, meta, ip, userAgent}`。`actorKind`：`'user' | 'cli' | 'system' | 'anonymous'`；`before`、`after`、`meta` 是 JSON 对象或 `null`；可空列为 `null`。审计内容本身按 §1.10 永不记录密码、token、注册码明文、TOTP 密钥、恢复码明文。

**v1.5 新增（第 12 项）** `action` 的取值：`GET /api/admin/audit-log` 返回的 `action` 目前是下面 40 个值之一，按 `server/`（main `7d51df8`）实际写入的值列出。共享类型里对应 `AUDIT_ACTIONS` 和 `AuditAction`；`auditRow.action` 的类型仍是 `string`，因为以后可能新增。

| 类别 | `targetKind` | `action` |
|---|---|---|
| 工时 | `time_entry` | `time_entry.clock_in`、`time_entry.clock_out`、`time_entry.admin_created`、`time_entry.admin_edited`、`time_entry.voided`、`time_entry.self_voided`（**v1.10**） |
| 报销 | `reimbursement` | `reimbursement.submitted`、`reimbursement.admin_edited`、`reimbursement.approved`、`reimbursement.rejected` |
| 修改申请 | 目标记录，即 `time_entry` 或 `reimbursement`（v1.5 第 10 项） | `change_request.created`、`change_request.withdrawn`、`change_request.approved`、`change_request.rejected` |
| 登录与会话 | `user`；`auth.login.failure` 和登录阶段的 `auth.lockout` 没有 targetKind（为 `null`） | `auth.login.success`、`auth.login.failure`、`auth.lockout`、`auth.logout`、`auth.logout_all`、`auth.password_changed`、`auth.mfa.success`、`auth.mfa.failure` |
| 二步验证 | `user`；`mfa.passkey.added`、`mfa.passkey.removed` 是 `webauthn_credential` | `mfa.totp.enrolled`、`mfa.totp.removed`、`mfa.passkey.added`、`mfa.passkey.removed`、`mfa.recovery.regenerated`、`mfa.recovery.used`、`mfa.reset_by_admin` |
| 注册码 / 重置码 | `registration_code`；`regcode.failed` 没有 targetKind（为 `null`） | `regcode.created`、`regcode.redeemed`、`regcode.failed`、`regcode.revoked` |
| 成员 | `user` | `user.created`、`user.display_name_changed`、`user.profile_updated`、`user.role_changed`、`user.password_reset`、`user.sessions_revoked`、`user.disabled`、`user.enabled` |
| 设置（**v1.8**） | `settings`，`targetId` 为 `ledger_timezone` | `settings.ledger_timezone_changed` |
| 展示链接（**v1.9**） | `share_page`，`targetId` 为展示页 id | `share.created`、`share.updated`、`share.revoked` |

- `reimbursement.approved` 和 `reimbursement.rejected` 由 `POST /api/admin/reimbursements/:id/decision` 写入，取请求里的 `decision`（只能是 `approved` 或 `rejected`）。
- 批准 `op:'void'` 的修改申请使记录作废时，写的是 `change_request.approved`，不另写 `time_entry.voided`。
- `user.disabled`、`user.enabled` 由管理员修改成员状态时写入。
- **v1.8**：`settings.ledger_timezone_changed` 在 v1.6 加入 `action` 枚举，这里补上它的 `targetKind`：`settings`，`targetId` 为 `ledger_timezone`。审计日志的 `targetKind` 目前的取值有 `time_entry`、`reimbursement`、`user`、`webauthn_credential`、`registration_code`、`settings`，以及没有目标时的 `null`；`targetKind` 查询参数按这些值过滤。**v1.9**：取值再增加 `share_page`。
- 列表**只增不改**：以后只会新增 `action`，不会删除或改名。客户端遇到不认识的 `action` 时，退回只显示 before/after。

**v1.2 新增** totals 接口的响应体：两个接口都**直接返回** §6.2 响应里的 `totals` 对象本身，不外包一层，也不带 §6.2 的 `page` 和 `users`；与展示页共用 §6.3 的同一个计算函数。
- 结构：`{perUser:[{userId, totalMinutes}], days:[{date, byUser:{[userId]: minutes}, totalMinutes}], grandTotalMinutes}`。
- 与展示页的唯一区别：展示页用页内临时 `key`（如 `u1`），这两个接口用**真实 userId**，`perUser[].key` 改为 `userId`，`byUser` 的键也是真实 userId。
- `GET /api/admin/totals`：`userIds` 省略时统计全部用户；给了 `userIds` 时只统计这些用户。
- `GET /api/me/totals`：只含调用者自己，`perUser` 只有一项，`grandTotalMinutes` 等于自己的合计。
- 两个接口的响应都**不含任何金额**。

### 5.7 分页、排序、校验
- 列表统一 **游标分页**：`?limit=50&cursor=<opaque>`，`limit` 1–200，默认 50；响应 `{items, nextCursor}`，`nextCursor=null` 表示到底。游标是 (排序键, id) 的 base64url，不可解析依赖。
- 固定排序：time_entries 按 `started_at DESC, id DESC`；其他按 `created_at DESC, id DESC`。
- 所有入参由 schema 校验（白名单字段，多余字段拒绝，防 mass assignment）；SQL 全部参数化。

### 5.8 修改申请状态机（含批准时的应用与记录）

| 当前 | 触发 | 执行者 | 条件 | 下一状态 | 副作用 |
|---|---|---|---|---|---|
| — | 创建 | employee | 目标是自己的；目标上没有 pending；diff 合法 | pending | 记 `base_version`；审计 `change_request.created` |
| pending | 撤回 | 申请人 | 仍为 pending | withdrawn | 写 decided_at；审计；目标不变 |
| pending | 驳回 | admin | 必填 note | rejected | 写 reviewer、note、decided_at；审计 |
| pending | 批准 | admin | 不是自己的申请；目标 `version == base_version` | approved | **同一事务**：重载目标 → 应用 diff（再次校验重叠/范围）→ `version+1` → 写 `applied_before`/`applied_after` → 写审计（before/after 全量）|
| pending | 批准但目标已变 | admin | version 不一致 | 不变 | `409 target_changed`；管理员改去驳回，员工重新申请 |
| approved / rejected / withdrawn | 任何 | — | 终态 | — | `409 change_request_not_pending` |
管理员**直接修改**不经申请：必须带 `reason`，同一事务内改目标、`version+1`、写审计（`before`/`after`）；若目标上有 pending 申请，申请不会自动处理（之后批准会因 `target_changed` 失败，管理员应顺手驳回）。

## 6. 展示页与总计

### 6.1 创建与管理（M4）
| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/share-pages | admin | `{title, userIds:[...], from, to, expiresAt?(默认+30天; null=永不)}`（**v1.12**：`showPhotos?`，默认 `false`；**v1.13**：`projectIds?`；**v2.9**：`password?`、`allowExport?`，默认 `true`） | `201 {id, token, url, expiresAt}`；**token 与 url 仅此一次**（**v1.12**：之后管理员仍可从列表的 `shareUrl` 查看，见 v1.12 第 6 项）；`400 range_invalid`、`404`（有不存在的 userId） |
| GET /api/share-pages | admin | `?status=active|expired|revoked&limit&cursor` | 元数据 + `accessCount` + `lastAccessedAt`；**不含 token**。**v1.2**：`{items:[sharePage], nextCursor}`，列表项见下 |
| PATCH /api/share-pages/:id | admin | `{title?, expiresAt?}`（**v1.12**：`showPhotos?`；**v1.13**：`projectIds?`；**v2.9**：`password?`（`null`/`""` 清密）、`allowExport?`） | 更新后的元数据 |
| POST /api/share-pages/:id/revoke | admin | — | `204`，立即生效 |
| DELETE /api/share-pages/:id | admin | — | **v2.2**：`204`；展示页不存在或已删除 → `404 not_found`；员工调用 → `404 not_found`。规则见文末「v2.2 增补：删除展示页」 |

**v1.9 新增（M4，PM 2026-12-13 定）**：
- `POST /api/share-pages`：`userIds` 必须是字符串数组，去重后为 1–200 个；重复的 id 去掉，保留第一次出现的位置和顺序，上限按去重后的个数计算。`title` 去掉首尾空白后为 1–80 个字符（按 Unicode 码点计），存去掉首尾空白后的值。不满足时返回 `422 validation_failed`，`details.field` 为 `userIds` 或 `title`。
- `expiresAt`：创建和修改时，必须是整分钟（秒为 00）的将来时刻，或 `null` 表示永不过期。创建时不传 `expiresAt`，默认为创建时刻加 30 天，截断到整分钟。不是整分钟、不是将来时刻或格式不对时，返回 `422 validation_failed {field:'expiresAt'}`。
- `POST /api/share-pages/:id/revoke`：对已撤销的展示页再次撤销，返回 `204`，保留第一次撤销的 `revokedAt` 和 `revokedBy`，不再写 `share.revoked` 审计行；因此每个展示页最多只有 1 条 `share.revoked`。
- `PATCH /api/share-pages/:id`：可以修改已撤销和已过期的展示页。已撤销的展示页修改后仍是已撤销。已过期的展示页把 `expiresAt` 改为将来的时刻或 `null` 后，状态恢复为 `active`。提交的值和当前值全部相同时返回 `200` 和当前的 sharePage，不写审计。
- 审计：`share.created` 的 `after` 为 `{title, userIds, from, to, expiresAt}`；`share.updated` 的 `before`/`after` 只含实际改变的 `title` 和 `expiresAt`；`share.revoked` 的 `after` 为 `{revokedAt}`。三者的 `targetKind` 为 `share_page`，`targetId` 为展示页 id。
前端链接形如 `https://<host>/s/<token>`（页面壳），数据来自 `GET /api/share/:token`。

**v1.2 新增** sharePage JSON（列表项）：`{id, title, status, userIds, from, to, expiresAt, revokedAt, revokedBy, createdBy, createdAt, lastAccessedAt, accessCount}`。
- `status`：由列推导，`'active' | 'expired' | 'revoked'`；`userIds` 按 `share_page_users.sort_order` 排序；`from`/`to` 即 `range_start`/`range_end`。
- **不含** token、`token_hash` 和 url；明文 token 和链接只在创建响应里出现一次（见上）。**v1.12**：列表项和 `PATCH` 响应增加 `shareUrl: string | null` 和 `showPhotos: boolean`，见 v1.12 第 6、7 项。
- `PATCH /api/share-pages/:id` 返回更新后的同一个 sharePage。

### 6.2 `GET /api/share/:token`（匿名、只读）

**v1.7（B11）**：响应里页头的 `page.timezone` 是当前账本时区 `settings.ledger_timezone`。修改账本时区后，已分享出去的展示页的 `page.timezone` 和汇总都按新时区计算（按 D4 追溯）。
- 无会话、无 cookie、无 CSRF；只响应 GET/HEAD；只返回创建时选定的成员和区间。
- 响应里**没有任何金额字段**（也没有邮箱、userId、备注、报销、审计）。成员用页内临时 `key`（如 `u1`）代替真实 ID，显示用 `displayName`。
- 未知、已撤销、已过期的 token **同一个** `404`：相同状态码、相同 JSON 体 `{"error":{"code":"not_found","message":"链接无效或已撤销"}}`、相同响应头，处理耗时也不应可区分（统一走一次索引查询后再判断）。
- 响应头：`Cache-Control: no-store`（撤销要立刻生效；Cloudflare 不会缓存带 no-store 的 JSON）、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`、`X-Content-Type-Options: nosniff`。
- 限频：每 IP 5 分钟内 30 次 404 → 10 分钟 `429 too_many_attempts`（429 与某个 token 的状态无关，所以不泄露信息）。**v1.1**：此处的 429 同样带 `Retry-After` 和 `details.retryAfterSeconds`。
- 日志里把路径里的 token 打码。

响应：
```json
{
  "page": { "title": "12 月工时", "from": "2026-12-01", "to": "2026-12-31",
            "timezone": "Europe/London", "generatedAt": "2026-12-13T11:00:00Z" },
  "users": [
    { "key": "u1", "displayName": "Alice", "totalMinutes": 2460,
      "days": [
        { "date": "2026-12-01", "minutes": 480,
          "slices": [ { "startedAt": "2026-12-01T09:00:00Z", "endedAt": "2026-12-01T17:00:00Z",
                        "minutes": 480, "continuesFromPrev": false, "continuesToNext": false } ] }
      ] }
  ],
  "totals": {
    "perUser":  [ { "key": "u1", "totalMinutes": 2460 } ],
    "days":     [ { "date": "2026-12-01", "byUser": { "u1": 480 }, "totalMinutes": 480 } ],
    "grandTotalMinutes": 2460
  }
}
```
- `users[].days` 只含有工时的日子，每个 slice 是**已按账本时区日界裁剪**的片段；`totals.days` 含区间内**每一天**（无工时为 0），供总计页的「按天明细」直接渲染；`grandTotalMinutes` 即「全员总计」那一行。
- 只统计 `status='closed'` 的记录；open 和 void 不计入、不出现。
- 契约测试：展示页响应的所有键名不得匹配 `/amount|rate|currency|pay|cost|price|money|email|reimb/i`。**v1.9**：正则不放宽，字段不改名。唯一的例外键是 `page.generatedAt`，因为它包含 “rate”；测试断言命中正则的键只有 `generatedAt` 这一个。
- **v1.9**：每次成功访问都会记录 `access_count` 和 `lastAccessedAt`，但每个展示页每分钟最多写一次：距上次写入不足 1 分钟的访问不再写入。因此 `accessCount` 会少计短时间内的多次访问。

**v1.12 新增**：响应增加 `page.showPhotos`；为 `true` 时每个 slice 增加 `photos: {id, mime}[]`。新增 `GET /api/share/:token/photos/:photoId`，凭展示页 token 读取照片，规则见 v1.12 第 7 项。

### 6.3 总计的计算（服务端，`GET /api/admin/totals` 与展示页共用同一函数；**v1.4**：函数和 `/api/me/totals`、`/api/admin/totals` 在 M2 实现，展示页在 M4）
1. 区间 [from, to] 为账本时区的本地日期，含首尾，转成 UTC 窗口 `[from 00:00 local, (to+1天) 00:00 local)`。
2. 取与窗口相交的 closed 记录，**裁剪**到窗口内（区间边界上的跨界记录只计窗口内的部分）。
3. 按账本时区的本地午夜切分成日片段，每片分钟 = UTC 差值（夏令时当天 23/25 小时自然正确；英国午夜整分钟，不产生小数）。
4. 每人、每天求和；每人合计 = 各天之和；全员每天合计 = 各人当天之和；`grandTotalMinutes` = 全部之和。三者在构造上一致，契约测试断言互相相等。
5. 视图所在时区、用户自己的时区都**不参与**。
6. **v1.4**：在 M3 实现账本时区设置之前，本节的总计和跨午夜切分都使用默认账本时区 `Europe/London`。
7. **v1.6**：M3 起使用当前的 `settings.ledger_timezone`。修改账本时区会按新时区重新划分所有历史记录的每日和每周汇总，包括 M4 展示页的汇总。每天的分钟数保持整数，各天之和等于总分钟数。必须有 2026-03-29 和 2026-10-25（Europe/London 夏令时切换日）的边界测试，断言各天分钟数为整数且之和等于总分钟数。

## 7. 时区与日期

| 项 | 规则 |
|---|---|
| 存储 | 全部 UTC ISO（秒固定 00）；日期字段（expense_date、区间）为纯日期串，不带时区 |
| 账本时区 | `settings.ledger_timezone`，默认 `Europe/London`；所有「按天」归属、区间解释、展示页汇总都用它 |
| 用户时区 | `users.timezone`，仅用于该用户自己界面的显示默认；不影响任何汇总。**v1.7（B11）**：保留字段，M3 起不参与按天划分和任何汇总 |
| 区间 | `from`/`to` 为账本本地日期，**含首尾**；列表接口和展示页同规则；非法（from>to、>366 天）→ `400 range_invalid`；**v1.4**：列表接口的 `from`、`to` 各自可选，只有两个都给时才检查 |
| 跨午夜 | 一条 22:00–02:00 的记录在汇总里**拆成两天**（前一天 120 分钟 + 后一天 120 分钟）；记录本身仍是一条，`totalMinutes` 不变 |
| 夏令时 | 切分按本地午夜的瞬时点，不按「+24 小时」；转冬令时当天 25 小时，夏令时当天 23 小时 |
| 列表接口的 from/to | 返回「与该窗口相交」的记录（跨界的整条返回，不裁剪）；裁剪只发生在汇总里 |

## 8. 安全

> 前提：整个应用经 Cloudflare Tunnel 直接对公网开放，**不用 Cloudflare Access**；所有防护在应用里。Cloudflare / Turnstile / 隧道的创建与配置由 Panda 手动完成，开发侧不碰；展示页**默认用独立子域名**（Panda 手动加主机名）；应用按路径 `/s/*` 识别展示页，不依赖主机名，两个主机名指向同一个服务。

| # | 措施 | 要求 |
|---|---|---|
| 1 | 密码 | argon2id（`3`）；不记录、不回显 |
| 2 | 会话 cookie | `__Host-sid`，`HttpOnly; Secure; SameSite=Lax`；token 不进 localStorage；库里只存哈希；启动时若检测到非 HTTPS 的生产配置则拒绝启动 |
| 3 | CSRF | 每个写请求带 `X-CSRF-Token` + `Origin` 校验（`3`）；无 CORS 头（只同源） |
| 4 | 二步验证 | **管理员必须**有 TOTP 或 passkey，引导里不可跳过，无二步的管理员会话停在 `enroll_required`；员工可选；恢复码哈希存储；最后一种二步不可删 |
| 5 | 会话策略 | 管理员 12h 空闲 / 7d 绝对；「登出所有设备」；改密码 / 停用 / 重置二步即撤销会话 |
| 6 | Turnstile | **只**在三个入口：登录 `/login`、注册 `/register`、兑换 `/redeem`（`/redeem` 同时承接注册码和密码重置码的兑换，没有单独的 `/reset` 入口）；服务端用 `TURNSTILE_SECRET` 调 `siteverify` 校验 token（附 remoteip），失败 → `400 turnstile_failed`，Turnstile 不可用时**拒绝**（fail closed）；`TURNSTILE_SECRET` 只来自环境变量，不进仓库、不进群、不进日志；站点密钥（公开）经 `GET /api/config` 下发；由 Panda 在自己的 Cloudflare 里创建 |
| 7 | 限频与锁定 | 见下表；所有锁定返回**同一条**通用提示 `429 too_many_attempts`「尝试太频繁，请稍后再试」，不透露是账号错还是密码错、账号存不存在。**v1.1**：每个 `429 too_many_attempts` 都带响应头 `Retry-After: <秒>` 和 `details.retryAfterSeconds`（整数秒，向上取整，至少 1），前端据此显示「请 N 分钟后再试」；通用提示文案不变 |
| 8 | 注册码 / 展示 token | 注册码 150 位、展示 token 256 位，均 CSPRNG；库里只存 SHA-256；展示页未知与已撤销都 `404`、同一响应 |
| 9 | 展示页响应头 | **`/s/*` 页面的 HTML** 和 `GET /api/share/:token` 的 JSON 都加 `Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`、`Cache-Control: no-store`（token 在页面自己的 URL 里，泄露主要从这个 HTML 发生）；全站其他页面默认 `Referrer-Policy: strict-origin-when-cross-origin`；页面**不加载任何第三方资源**（字体、统计、CDN 全部自托管） |
| 10 | 全站响应头 | `Content-Security-Policy`：`default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`（**无 inline script**；`style-src-attr 'unsafe-inline'` 只放行元素上的 `style=` 属性，给 React 的 `style={}` 用，`<style>` 标签和内联脚本仍然被挡）；`Strict-Transport-Security: max-age=31536000; includeSubDomains`（暂不加 preload）；`X-Content-Type-Options: nosniff`；`Permissions-Policy` 关掉不用的能力；`Cross-Origin-Opener-Policy: same-origin`。**CSP 按 HTML 入口分，不按前端路由分**（CSP 只对首次加载的 HTML 生效）。前端用 Vite 多入口：`/`（应用）、`/login`、`/register`、`/redeem`、`/s/*`（展示页），入口之间整页跳转。只有 `/login`、`/register`、`/redeem` 三个 HTML 的 CSP 额外放行 `script-src https://challenges.cloudflare.com` 和 `frame-src https://challenges.cloudflare.com`；`/` 和 `/s/*` 不放行。展示页入口不打包登录相关代码。服务端按请求路径给对应 HTML 发对应 CSP 头 |
| 11 | 服务端授权 | 每个接口、每个资源按「角色 + 所有者」在服务端校验（`4`）；员工查询在仓储层强制带 user_id；不是自己的一律 404；**永远不要信任客户端的角色判断**，前端隐藏按钮只是体验，不是安全 |
| 12 | 审计日志 | 必须有，只追加，管理员可读，见 `1.10；记录登录、改工时、注册码和展示链接的创建与撤销等 |
| 13 | 备份 | 每日一次 SQLite 在线备份（`VACUUM INTO` 或 backup API）到数据目录之外的备份目录，保留 14 天 + 8 周；备份加密（age，密钥不进仓库）；每月做一次恢复演练；备份里有哈希和加密后的 TOTP 密钥，也按敏感数据对待。备份目的地由 Panda 定 |
| 14 | 真实 IP | 应用只监听本机/隧道，不对外直连；仅在请求来自隧道时才信任 `CF-Connecting-IP`，否则按 IP 的限频可被伪造 |
| 15 | 其他 | 输出走框架转义，禁用 `dangerouslySetInnerHTML`；上传按魔数判类型、存 web 根之外、下载强制 attachment；日志脱敏（cookie、token、码、密码、展示页路径里的 token）；依赖 `npm audit` 进 CI |
| 16 | 机密配置 | `TURNSTILE_SECRET`、`TOTP_ENC_KEY`、`CSRF_HMAC_KEY`、`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN`、`APP_ORIGIN` 全走环境变量；仓库只放 `.env.example`（只有变量名） |

**限频表**（计数窗口 15 分钟，锁定 15 分钟，锁定期内的尝试不延长锁定）：
| 场景 | 键 | 阈值 | 动作 |
|---|---|---|---|
| 登录 | 每账号（规范化 email，不存在的也计） | 5 次失败 | 锁 15 分钟 |
| 登录 | 每 IP | 20 次失败 | 锁 15 分钟 |
| 二步验证（TOTP / 恢复码 / passkey） | 每用户 | 5 次失败 | 锁 15 分钟，并销毁当前 `mfa_pending` 会话 |
| 注册码预检和兑换 | 每 IP | 10 次失败 | 锁 15 分钟 |
| 展示页 token | 每 IP | 5 分钟内 30 次 404 | 锁 10 分钟 |
说明：①按账号锁定会让攻击者能故意锁住别人 15 分钟，这是公开登录的已知取舍，Turnstile 和按 IP 限频用来压低这种滥用；②外层由 Panda 在 Cloudflare 免费版里手动配一层限速规则；应用自己的限频照样生效，不依赖外层。

**v1.1 新增**：上表所有场景触发的 `429 too_many_attempts` 都带 `Retry-After`（秒）和 `details.retryAfterSeconds`。按账号的限频以规范化后的 email 为键（`login:acct:<sha256(规范化email)>`），账号不存在也照样计数、照样锁定，所以返回剩余秒数不会暴露账号是否存在。同时被多个键锁定时，取剩余时间最长的那个。

## 9. 默认已冻结（PM 2026-12-13 定，Panda 要改再说）

| # | 问题 | 当前默认 | 影响 |
|---|---|---|---|
| 1 | 时薪是按**人**还是按**项目**？（仅当内部仍要算钱，例如报销之外还要核算）| v1 **不存任何时薪**，也没有 rates 表；展示页永远不含金额 | 需要时新增 `user_rates` 或 `project_rates`（带生效日期），不改展示页契约 |
| 2 | 报销要不要上传收据？大小上限？ | 要；jpeg/png/webp/pdf，单个 ≤5 MiB，本地磁盘存储 | 决定要不要做 `files` 表和上传接口（M2）|
| 3 | 打卡记录是否不可变？ | 不可变：clock-out 即锁定，只能走修改申请或管理员直接改 | 若改为「员工可自己改」要重做权限矩阵和审计 |

## 10. 里程碑映射

| 里程碑 | 范围 | 接口 / 表 |
|---|---|---|
| M0 | 契约冻结 | 本文 |
| M1 账号、注册码、引导 | users、sessions、registration_codes、bootstrap CLI、登录/登出/登出所有设备、Turnstile、argon2id、CSRF、限频、**TOTP + passkey + 恢复码**、安全响应头、审计日志写入 | `5.1`、`5.2`、user_totp、webauthn_credentials、recovery_codes、auth_challenges、auth_throttle、audit_log |
| M2 打卡、报销、修改申请 | **v1.4**：打卡/幂等、本人记录、报销提交、收据上传、修改申请发起/撤回/查看和批准/驳回、管理员对工时和报销的直接修改与审批、审计日志查询接口、总计（每人 + 按天 + 全员，含 `/api/me/totals`、`/api/admin/totals`） | `5.3`、`5.4`、`5.5`（全部）、`5.6` 中的工时和报销管理员接口和 `GET /api/admin/audit-log`、`6.3`、time_entries、reimbursements、files、change_requests、idempotency_keys |
| M3 账本设置与成员管理 | **v1.4**：账本时区设置；成员管理的管理员界面（接口 `5.2` 已在 M1 实现） | `GET/PATCH /api/admin/settings`、`5.2` |
| M4 展示页 | 创建/撤销展示页、匿名接口、限频、响应头；总计复用 M2 的 `6.3` 函数 | `6`、share_pages、share_page_users |
| M5 部署 | 备份任务、隧道和 Turnstile 由 Panda 手动配置；部署需 Panda 批准 | `8` #13 |
首次代码 PR 之前，main 的 CI 和保护规则要到位（PM 已定）。

## 11. 后端自定的决定（PM 2026-12-13 已同意）
1. 首个管理员走「CLI 生成管理员注册码 → 正常引导」，不在环境变量里放密码。
2. 增加 `password_reset` 类型的一次性码，解决无邮件时的忘记密码。
3. 打卡时间由服务器定，且截到分钟；时长 = 分钟差，保证拆天后总和不差。
4. 展示页用页内 `key`，不暴露 userId；不显示备注和项目名（Panda 说只显示时长）；只统计 closed 记录。
5. 展示页创建后选人和区间不可改，只能改标题和过期；默认 30 天过期。
6. 展示页响应 `no-store`，撤销立即生效；不对单次访问写审计，只记 `accessCount`。
7. 管理员可打卡，也可直接改自己的工时（审计兜底，不做职责分离）；管理员不发起修改申请（直接改）；`self_approval_forbidden` 只防员工升级成管理员后批自己当员工时提的旧申请。v1.5：范围扩大为所有本人的修改申请和报销，批准、驳回都适用，见 §4。
8. 同一目标同时只能有一条 pending 申请；批准时目标版本变了就报 `target_changed`。
9. 会话时长（管理员 12h/7d，员工 7d/30d）和限频阈值是建议值。
10. 同一用户的记录不得时间重叠（`entry_overlap`）；服务端不自动关闭 open 记录。

---

## v2.1 增补：乌尔都语（`ur` + RTL）、自定义成员职位与充电 / 加油报销

### 1. 五语支持（新增乌尔都语 `ur` + RTL）

- 支持语言扩为 5 种：`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur`（原生名 `اردو`）；用户偏好 `users.locale` 与 `PATCH /api/me/preferences` 枚举同步扩为 `auto` | `zh-CN` | `zh-HK` | `en-GB` | `hi` | `ur`。
- `Accept-Language` 协商与浏览器 `navigator.languages` 映射放行 `ur` / `ur-*` → `ur`。
- 客户端切到 `ur` 时设置 `<html lang="ur" dir="rtl">`（其余 4 语为 `dir="ltr"`）；时间段、日期、金额、注册码、邮箱、`/s/` 链接保持 `dir="ltr"` 与 `unicode-bidi: isolate` 防双向倒序；UI 字体优先 `Noto Naskh Arabic` / `Noto Sans Arabic`，`[lang="ur"]` 行高 `1.65`；时长单位沿用「空格 + `.dur-u`」为 `گھنٹے`（时）、`منٹ`（分）。全站文案与 `/s/` 公开展示页补齐自然乌尔都语翻译。

### 2. 数据模型（迁移 v8）

- 新增 `positions` 表（`server-rs` 在 `ledger-store` 建同构表，`sqlite-import` 兼容 v1.15 升级库并自动补建）：
  - `id`（TEXT PK）、`code`（TEXT NULL UNIQUE，内置职位稳定标识，管理员自定义职位为 `NULL`）、`name`（TEXT NOT NULL，主名兜底）、`name_norm`（TEXT NOT NULL UNIQUE，trim 后小写唯一）、`name_i18n_json`（TEXT NULL，JSON 对象，键为 `zh-CN`/`zh-HK`/`en-GB`/`hi`/`ur` 子集，缺省回退 `name`）、`allow_charging_fuel`（INTEGER NOT NULL DEFAULT 0，是否开放 `charging` / `fuel` 报销）、`archived_at`（TEXT NULL，归档时间戳，未归档为 `NULL`）、`created_at`（TEXT NOT NULL）、`updated_at`（TEXT NOT NULL）。
- 启动迁移自动幂等预置 3 条内置五语职位（按 `code` 判重，不覆盖管理员后续修改）：
  - `driver_safety`（`allow_charging_fuel = 1`）：`zh-CN`: `司机 / 安全员`、`zh-HK`: `司機 / 安全員`、`en-GB`: `Driver / Safety Operator`、`hi`: `ड्राइवर / सेफ़्टी ऑपरेटर`、`ur`: `ڈرائیور / سیفٹی آپریٹر`
  - `test_engineer`（`allow_charging_fuel = 0`）：`zh-CN`: `测试工程师`、`zh-HK`: `測試工程師`、`en-GB`: `Test Engineer`、`hi`: `टेस्ट इंजीनियर`、`ur`: `ٹیسٹ انجینئر`
  - `field_app_engineer`（`allow_charging_fuel = 0`）：`zh-CN`: `前方应用工程师`、`zh-HK`: `現場應用工程師`、`en-GB`: `Field Application Engineer`、`hi`: `फ़ील्ड एप्लिकेशन इंजीनियर`、`ur`: `فیلڈ ایپلیکیشن انجینئر`
- `users` 表新增可空列 `position_id TEXT NULL REFERENCES positions(id)`；现网老账号默认 `NULL`（视为 `allowChargingFuel = false`）。
- `registration_codes` 表新增可空列 `preset_position_id TEXT NULL REFERENCES positions(id)`；成员凭该码注册时自动继承该职位（若注册时该职位已归档，仍保留其历史引用或由管理员后续改配，不阻断注册）。
- `reimbursements.category` 允许值由 5 项扩为 7 项：`transport` | `meals` | `lodging` | `supplies` | `other` | `charging` | `fuel`。

### 3. 职位接口与用户 / 注册码联动

- `GET /api/admin/positions`（管理员）：返回 `{ positions: Position[] }`，默认含未归档与已归档职位（支持 `?includeArchived=0` 仅返回未归档），每项含 `id`、`code`、`name`、`nameI18n`（可选）、`allowChargingFuel`、`archivedAt`、`createdAt`、`updatedAt`。
- `POST /api/admin/positions`（管理员）：请求 `{ name, nameI18n?, allowChargingFuel? }`（`name` 必填 1..60 字，`allowChargingFuel` 默认 `false`）；重名返 `409 position_name_taken`；成功返 `201 { position }` 并写审计 `position.created`。
- `PATCH /api/admin/positions/:id`（管理员）：请求 `{ name?, nameI18n?, allowChargingFuel?, archived? }`（至少一项）；重名返 `409 position_name_taken`，改归档状态（`archived: true` 写 `archivedAt`，`archived: false` 清空为 `null`）分别写审计 `position.archived` / `position.restored`，其余写 `position.updated`；已归档职位保留现成员与历史展示，但不可再新分配给成员或注册码（`409 position_archived`）。
- `PATCH /api/users/:id`（管理员）：允许传 `positionId?: string | null`（`null` 清空职位；指向不存在职位返 `404 not_found`，指向已归档职位返 `409 position_archived`）。
- `POST /api/registration-codes`（管理员）：允许传 `presetPositionId?: string | null`（校验同上）；`RegistrationCodeItem` 返回 `presetPositionId: string | null` 与 `presetPosition: PositionBrief | null`。
- `GET /api/auth/me` 与 `GET /api/users` 返回的 `SessionUser` / `UserSummary` 直接携带 `positionId: string | null` 与 `position: PositionBrief | null`（前端无需二次请求）。

### 4. `charging` / `fuel` 报销强校验与公开页边界

- 报销类别新增 `charging`（`充电` / `充電` / `EV Charging` / `चार्जिंग` / `ای وی چارجنگ`）与 `fuel`（`加油` / `入油` / `Fuel` / `ईंधन` / `ایندھن`）。
- 以下 3 个写入入口当目标类别为 `charging` 或 `fuel` 时，服务端强制双校验（不依赖前端隐藏）：
  1. `POST /api/reimbursements`（创建报销）
  2. `POST /api/reimbursements/:id/change-request`（员工发起修改申请，目标 `category` 为 `charging`/`fuel`，或原单为 `charging`/`fuel` 且试图清空凭证）
  3. `PATCH /api/reimbursements/:id`（管理员直接修改报销）
- **职位权限校验**：校验报销归属成员当前职位 `allowChargingFuel === true`；未设职位或为 `false` 一律返 `403 position_reimbursement_not_allowed`。
- **凭证强制校验**（v2.5 更新）：必须提供至少 1 个已入库且归属有效的凭证文件（`receiptFileIds` 或旧 `receiptFileId`，1–10 个），允许全部 9 种 `UploadedFileMime`（8 种图片格式 + `application/pdf`；v2.5 起放开 `charging` / `fuel` 的 PDF 凭证，不再拒绝 `application/pdf`；拒绝 `null` 或空数组 `[]`），不满足返 `422 validation_failed`（`details: { field: "receiptFileIds" }`，仅传旧字段时返 `"receiptFileId"`）。
- `/s/:token` 公开展示页继续保持零金额、零报销，不暴露职位权限或报销凭证。

---

## v2.1 增补：安装包下载地址

`GET /api/config` 的响应可包含以下三个可选下载地址，只放公开值：

| 字段 | 类型 | 来源环境变量 | 用途 |
|---|---|---|---|
| `appDownloadUrl` | `string \| null`，可省略 | `APP_DOWNLOAD_URL` | 签名 APK 的下载地址，供 Android 和 HarmonyOS 4 及更早版本使用 |
| `harmonyDownloadUrl` | `string \| null`，可省略 | `HARMONY_DOWNLOAD_URL` | 签名 HAP（`entry-default-signed.hap`）的下载地址，供 HarmonyOS NEXT（HarmonyOS 5 及以后）使用 |
| `ubuntuDownloadUrl` | `string \| null`，可省略 | `UBUNTU_DOWNLOAD_URL` | Ubuntu Touch（Ubuntu Phone）`.click` 安装包的下载地址，供 Ubuntu Phone 使用 |

- 三个字段的校验规则相同：只接受 `https://` 地址。环境变量未设置、为空或不是 `https://` 时，对应字段返回 `null`。
- `appDownloadUrl` 继续只给 APK 使用。
- HarmonyOS NEXT 的安装弹窗只读取 `harmonyDownloadUrl`。该字段为 `null` 或省略时，弹窗直接退回网页的「添加到桌面」，不提供 APK 下载，因为 HarmonyOS NEXT 不能安装 APK。
- Ubuntu Phone 的安装弹窗只读取 `ubuntuDownloadUrl`。该字段为 `null` 或省略时，弹窗直接退回网页的「添加到桌面」，不提供 APK 或 HAP 下载。
- 安装包分发方式与 APK 相同，挂在 GitHub Release 上直接下载。签名材料放在仓库外，不进 git。

---

## v2.2 增补：删除展示页

Panda 2026-12-20 要求展示页除了撤销，还要能删除。撤销保留不变，删除和撤销并存。

新增 `DELETE /api/share-pages/:id`，只允许管理员调用。员工调用返回 `404 not_found`，与其他管理员接口一致。请求没有请求体，照常带 CSRF。成功返回 `204`，没有响应体，与 `POST /api/share-pages/:id/revoke` 一致。

- 有效（`active`）、已过期（`expired`）和已撤销（`revoked`）的展示页都可以删除。删除前不需要先撤销。
- 展示页不存在，或已经被删除：返回 `404 not_found`，不写审计。重复删除不作为幂等成功。
- 删除是物理删除，删除 `share_pages` 中的这一行，删除后不能恢复。Rust 后端把选定成员和选定项目存在这一行的 `user_ids_json` 和 `project_ids_json` 字段里（v2.0 迁移把原来的关联表 `share_page_users` 和 `share_page_projects` 并入了这两个字段，见 `server-rs/src/migrate.rs`），所以删除这一行时，选定成员和选定项目随之删除。仍使用关联表 `share_page_users` 和 `share_page_projects` 的实现（如 Node 参考后端），在同一事务内删除其中属于这个展示页的关联行。
- 删除后，这条展示页不再出现在 `GET /api/share-pages` 的任何 `status` 筛选结果里。对它调用 `PATCH /api/share-pages/:id` 或 `POST /api/share-pages/:id/revoke` 返回 `404 not_found`。
- 删除有效的展示页后，原来的公开链接立即失效。`GET /api/share/:token` 和 `GET /api/share/:token/photos/:photoId` 返回与未知、已撤销、已过期链接相同的 `404 not_found`，响应体为 `{"error":{"code":"not_found","message":"链接无效或已撤销"}}`，响应头也相同。
- 判断顺序：会话与 CSRF → 管理员权限 → `404 not_found`。检查、删除和写审计在同一个事务内。
- 审计：写一条 `share.deleted`，`target_kind` 为 `share_page`，`target_id` 为展示页 id。`before` 为 `{title, status}`，`status` 是删除前的 `active`、`expired` 或 `revoked`；`after` 为 `null`。审计行不包含 token、`token_hash`、`token_enc` 和链接。该展示页之前的 `share.created`、`share.updated`、`share.revoked` 审计行保留。
- `share.deleted` 加入 `AUDIT_ACTIONS`，审计 action 从 59 个增加到 60 个。
- 撤销的规则不变：`POST /api/share-pages/:id/revoke` 让链接立即失效，记录留在列表里，状态为 `revoked`。
- 前端：展示页列表的每一行都显示「删除」，包括已撤销的行。点「删除」后先弹出确认框，写明展示页标题和删除后不能恢复。5 种语言 `zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur` 都要有按钮和确认框的文案，乌尔都语按从右到左排版。
---

## v2.3 增补：工时类型（正常 / 加班）

Panda 2026-12-20 要求落地加班逻辑，PM 定案升级为契约 v2.3（只增不改）。只记工时类型、不算钱：系统仍不存时薪、加班倍率或任何金额，公开展示页也仍零金额、零倍率、零邮箱、零备注、零内部 ID。

### 1. 请求与响应字段（`isOvertime: boolean`）

- **全入口请求**：
  - `POST /api/clock/in`、`POST /api/time-entries/manual`、`POST /api/admin/time-entries` 请求体均增加可选字段 `isOvertime?: boolean`。缺省为 `false`；传非布尔值（如字符串、数字、`null`）返回 `422 validation_failed`，`details` 为 `{ field: "isOvertime" }`。
  - `PATCH /api/admin/time-entries/:id` 与 `POST /api/change-requests`（`targetKind = "time_entry"`、`op = "update"`）的 `TimeEntryDiff` / `proposedDiff` 白名单增加 `isOvertime?: boolean`；传非布尔值同样返回 `422 validation_failed`（`details: { field: "isOvertime" }`）。
  - 修改申请和管理员直接修改继续遵守 v1.5 空修改规则：如果带上来的 `isOvertime` 与当前记录值相同且没有其他字段变化，返回 `422 validation_failed`（`details: { field: "body" }`）；如果有变化，修改申请批准后更新目标工时记录的 `is_overtime`，`appliedBefore` / `appliedAfter` 记录变更前后的 `isOvertime`。
- **响应与展示页**：
  - `TimeEntry` JSON 统一返回 `isOvertime: boolean`（默认 `false`），覆盖所有返回 `TimeEntry` 的接口（打卡状态、上班/下班、补记、工时列表、单条详情、管理员新建/修改等）。`shared/contract.ts` 中暂标为可选 `isOvertime?: boolean`，保证前后端分步合入期间类型检查通过。
  - `GET /api/share/:token` 的每个 `ShareSlice` 统一返回 `isOvertime: boolean`（默认 `false`）。所有汇总字段（`totalMinutes`、`grandTotalMinutes` 及按日分钟数）计算方式不变，仍为全部非作废记录的整数分钟之和，不乘任何倍率。

### 2. 存储与 `ledger-store` 兼容

- Rust 后端（`server-rs` + `ledger-store`）：`time_entries` 记录新增 `is_overtime` 字段，API 层统一序列化为 JSON 布尔 `isOvertime`。历史记录缺少 `is_overtime` 字段时按 `false` 读取，无需破坏性迁移或停机回填。
- `timesheet-server sqlite-import` 导入未含 `is_overtime` 列的旧 SQLite 库时，自动按 `false` 补齐。
- 若存在仍使用 SQLite 关系表的参考实现：`time_entries` 新增列 `is_overtime INTEGER NOT NULL DEFAULT 0 CHECK (is_overtime IN (0, 1))`。
- `change_requests` 存储结构不变，`proposed_diff_json`、`applied_before_json`、`applied_after_json` 的白名单增加 `isOvertime`。

### 3. 审计日志

- 不新增审计 action，`AUDIT_ACTIONS` 维持 **60 个**（与 v2.2 一致）。
- 现有的 `time_entry.clock_in`、`time_entry.manual_created`、`time_entry.admin_created`、`time_entry.admin_edited`、`change_request.created`、`change_request.approved` 的 `before` / `after` 快照自动包含 `isOvertime`。

### 4. 五语前端文案与展示边界（含乌尔都语 `ur`）

- 打卡、补记工时、管理员新建/修改工时、员工发起修改申请统一使用 `Seg` 两段切换（默认「正常」；管理员改记录与员工修改申请默认回填原记录的 `isOvertime`）。打卡进行中状态条仅在当前班次为加班时挂标签。
- 内部工时列表与公开展示页 `/s/<token>` 仅在 `isOvertime === true` 的条目上挂 `.tag.warn` 琥珀细框方角标签（无图标、无金额/倍率），正常班不挂标签。审批 diff 仅在 `isOvertime` 有变化时显示一行（`字段：旧值 → 新值`，用五语全词），未改不显示。
- 五语文案对照（乌尔都语按 RTL 排版）：
  - `zh-CN`：字段 `工时类型`｜选项 `正常` / `加班`｜标签 `加班`
  - `zh-HK`：字段 `工時類型`｜选项 `正常` / `加班`｜标签 `加班`
  - `en-GB`：字段 `Work type`｜选项 `Regular` / `Overtime`｜标签 `Overtime`
  - `hi`：字段 `कार्य प्रकार`｜选项 `सामान्य` / `ओवरटाइम`｜标签 `ओवरटाइम`
  - `ur`：字段 `کام کی قسم`｜选项 `معمول` / `اوور ٹائم`｜标签 `اوور ٹائم`

---

## v2.4 增补：文件上传扩容与图片格式扩展

Panda 2026-12-21 反馈手机原图尺寸与格式受限，PM 定案升级为契约 v2.4（只增不改，兼容既有文件与接口）：

### 1. 大小上限与请求体边界

- `POST /api/files` 单个文件大小上限由 5 MiB（5,242,880 字节）提升至 **50 MiB（52,428,800 字节，`50 * 1024 * 1024`）**，超出返回 `413 file_too_large`。
- HTTP 层仅对 `POST /api/files` 放宽请求体上限至 **55 MiB**（覆盖 50 MiB 文件本体与 `multipart/form-data` 边界开销）；普通 JSON 接口维持原有小上限，防止大请求体导致内存耗尽。

### 2. 允许的格式白名单与魔数校验

- **图片白名单（8 种，`ImageMime`）**：`image/jpeg`、`image/png`、`image/webp`、`image/heic`、`image/heif`、`image/avif`、`image/gif`、`image/bmp`。
  - 适用于：工时打卡/补录照片（`photoIds`）、展示页照片（`ShareSlice.photos`）。
  - **继续禁止 SVG（`image/svg+xml`）**以防 XSS。
- **报销凭证白名单（9 种，`UploadedFileMime`）**：上述 8 种图片格式 + `application/pdf`（v2.5 起所有 7 个报销类目含 `charging` / `fuel` 统一允许图片 + PDF）。
- **魔数 / ISO-BMFF `ftyp` 校验**（继续不信任客户端 `Content-Type` 与文件名；不在白名单返 `415 unsupported_file_type`）：
  - `image/jpeg`（`.jpg`）：`FF D8 FF`
  - `image/png`（`.png`）：`89 50 4E 47 0D 0A 1A 0A`
  - `image/webp`（`.webp`）：`RIFF....WEBP`
  - `image/gif`（`.gif`）：`GIF87a` 或 `GIF89a`
  - `image/bmp`（`.bmp`）：`BM`
  - `image/heic`（`.heic`）：ISO-BMFF `ftyp` box，major/compatible brand 命中 `heic` / `heix` / `hevc` / `hevx` / `heim` / `heis` / `hevm` / `hevs`
  - `image/heif`（`.heif`）：ISO-BMFF `ftyp` box，brand 命中 `mif1` / `msf1`（且未先命中 HEIC/AVIF）
  - `image/avif`（`.avif`）：ISO-BMFF `ftyp` box，brand 命中 `avif` / `avis`
  - `application/pdf`（`.pdf`）：前 1024 字节内包含 `%PDF-<数字>`（对齐 ISO 32000，兼容 UTF-8 BOM / 前导空白 / 前缀头；同时显式拒绝 `<` 开头的 HTML/XML/SVG polyglot，#146 / v2.5）
- `GET /api/files/:id` 下载文件名仍为 `receipt-<id>.<ext>`，`<ext>` 按上表映射；`GET /api/share/:token/photos/:photoId` 返回已存 `mime`。

### 3. 前端对齐要求

- 文件选择器 `accept`、前端单文件大小校验（50 MiB）与 5 语（`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur`）提示文案同步更新。
- 浏览器无法原生解码渲染的图片格式（例如非 Safari 浏览器下的 HEIC/HEIF），缩略图与大图预览优雅降级为占位卡片并提供点击打开/下载原图入口，不出现破图。

---

## v2.5 增补：单报销多凭证、全类目 PDF 与工时删除口径

Panda 2026-12-24 提出工作记录删除入口、单报销多凭证、多选上传及充电/加油类目开放 PDF，PM 定案升级为契约 v2.5（只增不改，完全向后兼容存量单凭证数据与旧客户端）。

### 1. 单报销多凭证（add-only，上限 10 张）

- **数量与大小上限**：
  - 常量 `REIMBURSEMENT_MAX_RECEIPTS = 10`；单条报销最多关联 **10 个**凭证文件，单个文件仍遵循 v2.4 上限（50 MiB / 52,428,800 字节）。
  - 普通类目（`transport` / `meals` / `lodging` / `supplies` / `other`）允许 **0–10 个**凭证；`charging` / `fuel` 类目仍强制至少 **1 个**（**1–10 个**）凭证。
- **请求字段（向后兼容旧 `receiptFileId`）**：
  - `POST /api/reimbursements`（`CreateReimbursementRequest`）、`POST /api/change-requests` / `POST /api/reimbursements/:id/change-request`（`ReimbursementDiff`）与 `PATCH /api/admin/reimbursements/:id`（`AdminPatchReimbursementRequest`）均新增可选字段 `receiptFileIds?: Id[]`。
  - **优先级与兼容**：同时传入 `receiptFileIds` 与旧 `receiptFileId` 时，以 `receiptFileIds` 为准；仅传旧 `receiptFileId` 时等价于 `[receiptFileId]`（修改请求传 `receiptFileId: null` 等价于 `receiptFileIds: []`）。
  - **校验规则**：
    - `receiptFileIds` 必须为字符串数组，长度不超过 10，不含重复 ID；每个 ID 必须已入库、MIME 在 `UploadedFileMime`（9 种）内，且属于报销所有者本人上传。
    - 任一校验失败返回 `422 validation_failed`，`details` 为 `{ field: "receiptFileIds" }`（仅传旧字段 `receiptFileId` 触发校验失败时仍返 `{ field: "receiptFileId" }`）。
    - `charging` / `fuel` 类目在创建或修改后最终凭证列表为空时，返 `422 validation_failed`（`field: "receiptFileIds"` 或 `"receiptFileId"`）。
    - 修改申请与管理员 PATCH 继续遵循 v1.5 空修改规则：若最终凭证 ID 列表与当前记录完全一致且无其他字段变更，返回 `422 validation_failed { field: "body" }`。
- **响应字段（向后兼容存量单凭证）**：
  - `Reimbursement` JSON 新增 `receipts: UploadedFile[]`（即 `{ id, mime, sizeBytes }[]`，按提交顺序排列；无凭证为 `[]`；`shared/contract.ts` 过渡期标为可选 `receipts?: ReimbursementReceipt[]`，v2.5 后端落地后所有返回报销的接口统一携带）。
  - 保留旧字段并由 `receipts` 派生：
    - `receiptFileId` 始终等于 `receipts[0]?.id ?? null`
    - `receipt` 始终等于 `receipts[0] ? { mime: receipts[0].mime, sizeBytes: receipts[0].sizeBytes } : null`
  - **存量零迁移兼容**：历史数据仅有 `receipt_file_id`、无多凭证存储字段/关联行时，读取自动映射为 1 元素 `receipts` 数组（`receipt_file_id` 为空则 `[]`）；写入多凭证时同时将首张 ID 同步写入 `receipt_file_id`（无凭证写 `null`），确保旧读取逻辑与备份导入零丢失。
- **审计日志**：不新增审计 action，`AUDIT_ACTIONS` 维持 **60 个**；报销创建、修改申请审批与管理员 PATCH 的 `before` / `after` 快照同步记录 `receiptFileIds`（或 `receipts`）。

### 2. 全类目开放 PDF 与 PDF 魔数探测（对齐 #146）

- 所有 7 个报销类目（含 `charging`、`fuel`）统一支持 9 种 `UploadedFileMime`（8 种图片 + `application/pdf`），不再对 `charging` / `fuel` 拒绝 `application/pdf`；`charging` / `fuel` 仍保留职位 `allowChargingFuel = true` 权限校验与「至少 1 张凭证」必填校验。
- `POST /api/files` 的 PDF 魔数检测对齐 ISO 32000：在前 1024 字节内扫描 `%PDF-<数字>`（支持 UTF-8 BOM、前导空白与前缀头），并显式拒绝 `<` 开头的 HTML/XML/SVG polyglot（已随 #146 落地）。

### 3. 工作记录删除与多选上传口径

- **工作记录删除（软作废，不物理删除）**：
  - 删除按钮置于单条工时记录编辑/详情页底部危险区（不放列表行防误触），需二次确认；删除后返回列表并保留原时间窗口与筛选条件。
  - **管理员**：在个人记录详情 `#/records/:id` 与成员记录详情 `#/members/:uid/entries/:id` 均可删除，调用 `POST /api/admin/time-entries/:id/void`（无时间窗口限制，`reason` 必填，写 `time_entry.voided` 审计）。
  - **普通成员**：仅可删除本人记录，调用 `POST /api/time-entries/:id/self-void`（v2.5 起**取消 15 分钟时间窗口限制**，允许随时作废本人 `open` 或 `closed` 记录，前提为无 pending 修改申请且所属项目未归档；不再触发 `409 void_window_expired`，错误码保留在枚举中以兼容旧客户端；写 `time_entry.self_voided` 审计）。
  - **同语义别名**：新增 `DELETE /api/time-entries/:id` 作为软作废同语义别名（按调用方角色与权限路由至对应软作废逻辑，不物理删除）。
  - **已归档项目只读保护**：所属项目已归档的记录，调用 `self-void`、`admin/void` 或 `DELETE /api/time-entries/:id` 均返回 `409 project_archived`。
- **多选上传**：
  - 工时照片与报销凭证的 `<input type="file">` 均启用 `multiple`；一次选超剩余名额时按选择顺序截断至上限并提示；单文件超限/格式错仅独立报错该项，不阻断同批其余文件上传。
  - 5 种语言（`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur` 含 RTL）同步覆盖删除按钮、确认交互与多凭证网格/报错文案。
---

## v2.6 增补：当日工作记录免审批直改与修改记录附件

### 1. 当日工作记录免审批直改（`PATCH /api/time-entries/:id`）

- **适用范围与判定口径（服务端权威判定）**：
  - 开放 `PATCH /api/time-entries/:id` 给普通成员（`employee`）用于修改**本人当日**工作记录，直接生效、免管理员审批；管理员调用仍不限日期（`PATCH /api/admin/time-entries/:id` 保持管理员专用且 `reason` 必填）。
  - 「当日」按账本时区 `ledgerTimezone`（默认 `Europe/London`）计算：`today = localDate(serverNow, ledgerTimezone)`（`YYYY-MM-DD`），记录归属日 `workDate = localDate(entry.startedAt, ledgerTimezone)`。
  - 普通成员允许直改必须同时满足：
    1. 记录归属本人（`entry.userId === caller.id`），否则返回 `404 not_found`（不泄露他人记录）。
    2. `entry.status !== 'void'`；若本人记录已作废，返回 `422 validation_failed {field:'targetId'}`。
    3. `workDate === today`；历史日期（`workDate < today`）或跨日非当日记录返回 **`409 direct_edit_not_allowed`**，客户端引导改走 `POST /api/change-requests` 提交修改申请。
    4. 若请求修改了 `startedAt`，修改后的 `localDate(newStartedAt, ledgerTimezone)` 也必须等于 `today`（防止将当日记录改到历史日期绕过审批），否则返回 `409 direct_edit_not_allowed`。
    5. 所属项目（及目标 `projectId`）未归档，否则返回 `409 project_archived`；普通成员切换 `projectId` 时目标项目必须已派遣给自己且为 `active`，否则返回 `403 project_not_assigned`。
    6. 该记录当前没有 `pending` 修改申请，否则返回 `409 change_request_pending`。
  - 时间与重叠校验沿用 §5.3 / §5.6：截断到分钟、不晚于服务器当前分钟、`endedAt > startedAt`（`422 validation_failed` 带 `details.field` 与 `details.reason`）、与同用户其他非 void 记录不重叠（`409 entry_overlap` 带 `details.conflicting`）。若传入 `expectedVersion` 且与当前 `version` 不一致，返回 `409 version_conflict`。
- **请求体（`PatchTimeEntryRequest`）**：
  - `{startedAt?, endedAt?, project?, projectId?, note?, isOvertime?, photoFileIds?, attachmentFileIds?, reason?, expectedVersion?}`。
  - 普通成员当日直改 `reason` 为**可选**（trim 后 ≤ 500 字符）；至少修改一个有效字段（含 `photoFileIds` 或 `attachmentFileIds`），否则返回 `422 validation_failed {field:'body'}`。
  - `photoFileIds?: Id[]`：可选，全量替换该时段打卡照片（`0..=3` 张，仅允许 8 种图片 MIME，同打卡规则）。
  - `attachmentFileIds?: Id[]`：可选，本次修改记录的凭证附件（`0..=10` 份，支持全部 9 种 `UploadedFileMime` 含图片 + PDF，单文件 ≤ 50 MiB）。
- **响应与强制修改记录**：
  - 成功返回 `200 {entry, revision}`（`entry` 为更新后的 `TimeEntry`，`version + 1`；`revision` 为本次生成的 `EntryRevision`）。
  - 同一事务内**强制写入审计日志与修改记录**：
    - `audit_log` 新增只增动作 **`time_entry.self_edited`**（`targetKind = 'time_entry'`，`targetId = entry.id`，`before` / `after` 含改前/改后快照及 `photoFileIds`，`meta` 含 `{reason, attachmentFileIds, directEdit: true, workDate}`）。
    - 同步持久化结构化修改记录（供本人与管理员在记录详情/修改记录列表中查阅与下载附件）。
- **便捷标识（`TimeEntry.canDirectEdit`）**：
  - `TimeEntry` JSON 增加可选布尔字段 `canDirectEdit?: boolean`（服务端按调用者角色与上述 6 条规则计算；v2.6 后端落地后始终返回）。客户端优先以 `canDirectEdit` 决定展示「修改记录」（免理由直改）还是「申请修改」（填理由走审批），避免本机时钟与 `ledgerTimezone` 偏差。

### 2. 修改记录与修改申请附件（`attachmentFileIds` / `attachments`）

- **上传与限制**：
  - 复用 `POST /api/files`（`multipart/form-data`，字段名 `file`，单文件上限 50 MiB = `52,428,800` 字节，按文件魔数校验 8 种图片 + `application/pdf`，不信任扩展名与 `Content-Type`）。
  - 单次修改或单条修改申请最多附带 **`10` 份**附件（`CHANGE_ATTACHMENT_MAX_FILES = 10`）；超限返回 `422 validation_failed {field:'attachmentFileIds'}`；重复 `fileId` 按原序去重。
  - 文件归属校验：`attachmentFileIds` 中每个 `fileId` 必须存在于 `files` 表，且满足「由当前调用者上传（`owner_user_id === caller.id`）」或「已关联至当前目标记录/申请」或「调用者为 `admin`」，否则返回 `422 validation_failed {field:'attachmentFileIds'}`。
- **附件对象结构（`ChangeAttachment`）**：
  - `{id, mime, sizeBytes, filename?}`（与 `UploadedFile` 兼容，附加可选原始文件名 `filename` 供图片/PDF 预览与下载展示）。
- **三处编辑/申请入口全覆盖**：
  1. **当日直改**（`PATCH /api/time-entries/:id`）：支持 `attachmentFileIds?: Id[]`（修改记录凭证，0..=10，图片 + PDF）与 `photoFileIds?: Id[]`（时段照片，0..=3，图片）。
  2. **跨日修改申请**（`POST /api/change-requests`）：
     - 顶层请求体新增 `attachmentFileIds?: Id[]`（0..=10，图片 + PDF，适用于 `time_entry` 与 `reimbursement` 的 `update` / `void` 申请）。
     - `TimeEntryDiff`（`proposedDiff`）白名单新增 `projectId?: Id | null` 与 `photoFileIds?: Id[]`（0..=3，图片），支持跨日工时申请一并增删时段照片；`ReimbursementDiff` 沿用 v2.5 的 `receiptFileIds?: Id[]`（0..=10，图片 + PDF）。
     - `ChangeRequest` 响应对象新增 `attachments?: ChangeAttachment[]`（v2.6 后端落地后始终返回数组 `[]`；历史申请返回 `[]`）。审批页可同时对照原附件与申请附件/新照片。
  3. **管理员直接修改**（`PATCH /api/admin/time-entries/:id` 与 `PATCH /api/admin/reimbursements/:id`）：
     - 均新增可选 `attachmentFileIds?: Id[]`（0..=10，图片 + PDF）写入本次修改记录与审计；`PATCH /api/admin/time-entries/:id` 同时支持 `photoFileIds?: Id[]`（0..=3，图片）。
- **附件读取与下载权限（`GET /api/files/:id` 扩展）**：
  - 在原有「`admin` 或文件上传者本人（`owner_user_id === caller.id`）」基础上，v2.6 扩展：若文件已作为修改记录或修改申请的附件关联到某条 `time_entry` 或 `reimbursement`，则该**目标记录的所属成员（`target.userId === caller.id`）**同样有权调用 `GET /api/files/:id` 查看与下载（防止管理员替成员编辑并上传附件后，成员本人无法查看）。其余用户一律返回 `404 not_found`。

### 3. 修改记录查询接口（`EntryRevision`）

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| GET /api/time-entries/:id/revisions | 会话 | — | `200 {items: EntryRevision[]}`，按 `createdAt DESC, id DESC` 排序；普通成员仅可查本人记录，他人或不存在 → `404 not_found` |
| GET /api/reimbursements/:id/revisions | 会话 | — | `200 {items: EntryRevision[]}`，按 `createdAt DESC, id DESC` 排序；普通成员仅可查本人报销，他人或不存在 → `404 not_found` |

- `EntryRevision` JSON：`{id, targetKind, targetId, kind, actorUserId, actorDisplayName, reason, before, after, attachments, changeRequestId, createdAt}`。
  - `kind`：`'direct_edit'`（员工当日直改 `time_entry.self_edited`）| `'admin_edit'`（管理员直接修改）| `'change_request'`（修改申请批准生效 `change_request.approved`）。
  - `attachments`：`ChangeAttachment[]`（无附件时为 `[]`）；`changeRequestId` 仅 `kind === 'change_request'` 时非 `null`。
  - 修改记录对普通成员与管理员均只读，不可删除或篡改。

### 4. 设置内分角色指南 5 语同步更新清单（`client/src/app/guideCopy.ts`）

- 保持角色严格隔离（成员仅见 `member` 指南、管理员仅见 `admin` 指南），5 语（`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur` 含 RTL）需同步更新以下两处条目：
  1. **用户指南 `member.sections[id="records"]`（第 2 节，第 3 条步骤）**：
     - 现行文案仅写「点击『申请修改』填写原因，管理员通过后会自动更新」。
     - 更新为：区分**当日记录**（点「修改记录」可直接保存并上传图片或 PDF 附件，免审批、自动留存修改记录）与**往日记录**（点「申请修改」填写原因并可上传凭证附件，管理员批准后生效）。
  2. **管理员指南 `admin.sections[id="approvals"]`（第 2 节，第 1–2 条步骤）**：
     - 现行文案仅写「核对前后变动后批准或驳回」「在『工时』列表直接修改」。
     - 更新为：在「审批」中核对跨日修改申请的前后变动与凭证附件（图片/PDF）后批准或驳回；成员当日直接修改的记录及附件会自动写入修改记录，管理员在记录详情与「工时」列表中可随时查看、下载附件或继续直接调整并补充附件。

## v2.7 增补：多用户结算与流式 ZIP 导出（适配 Worklog）

> **费率口径说明（待 PM / Panda 确认的唯一差异项）**：`PandaQuQ/worklog` 为单用户薪资工具，项目维度带有日薪、加班时薪与通勤费；而 `client-timesheet` 现有模型为多用户工时与多币种报销账本，**不存储时薪、日薪、加班倍率或通勤费**（工时记录只有 `durationMinutes` + `isOvertime`，报销只有 `amountMinor` + `currency` 且归属成员而非项目）。v2.7 契约在不破坏现有「只记工时类型、不算薪资」原则的前提下，完整落地多用户结算（**正常工时 + 加班工时 + 多币种已批准报销**）与流式 ZIP + `.xlsx` 导出；若后续需要按成员或项目配置时薪/加班倍率折算工资，可在 v2.8 以只增不改字段叠加，不影响 v2.7 任何表结构与接口。

### 1. 数据模型与 `ledger-store` 兼容迁移

- **只增不改存储结构**（旧记录缺失结算字段时按未结读取，无需破坏性迁移）：
  1. `settlements`（结算主表，只追加、禁止硬删）：
     - `{id, from_date, to_date, note, created_by, created_at, undone_at, undone_by, undo_reason}`
     - `from_date` / `to_date`：`YYYY-MM-DD` 闭区间；`undone_at` 为 `null` 表示有效结算，非 `null` 表示已撤销。
  2. `settlement_time_entry_lines`（结算工时明细行）：
     - `{id, settlement_id, time_entry_id, user_id, project_id, project_name, is_overtime, duration_minutes}`
     - 业务不变量：在所有**有效结算**（`settlements.undone_at IS NULL`）中，同一 `time_entry_id` 最多只能属于 **1** 条有效结算行（每条 `time_entry` 本身已由 `is_overtime` 区分正常/加班，天然是原子可结单元；管理员可先结正常工时、留待后续再结加班工时）。
  3. `settlement_reimbursement_lines`（结算报销明细行）：
     - `{id, settlement_id, reimbursement_id, user_id, amount_minor, currency}`
     - 业务不变量：在所有有效结算中，同一 `reimbursement_id` 最多只能属于 **1** 条有效结算行。
  4. `time_entries` 与 `reimbursements` 的派生已结字段：
     - `settled_at: IsoMinute | null`、`settled_by_settlement_id: Id | null`。
     - 始终由当前有效结算行派生，禁止用历史快照覆写。
- **既有 JSON 对象扩展（只增不改）**：
  - `TimeEntry` 与 `Reimbursement` 均新增可选字段（v2.7 后端落地后始终返回）：
    - `settled?: boolean`（`settledAt !== null`）
    - `settledAt?: IsoMinute | null`
    - `settlementId?: Id | null`（指向当前有效结算 ID，未结为 `null`）

### 2. 多用户结算 API 与权限边界

通用权限沿用 §4 与 §1.3：管理员专用 `/api/admin/*` 接口对普通成员一律返回 `404 not_found`；普通成员仅可通过 `/api/me/*` 查看和导出**本人**数据，公开展示页 `/api/share/:token` **严禁**暴露结算记录、金额或导出入口。

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/admin/settlements/preview | admin | `SettlementPreviewRequest` | `200 SettlementPreviewResponse`（纯只读预览，**不落库**）；非法日期或区间 > 366 天 → `400 range_invalid` |
| POST /api/admin/settlements | admin | `ConfirmSettlementRequest` + `Idempotency-Key` 头 | `201 {settlement: SettlementRecord}`；无可结条目 → `409 settlement_empty`；选中条目存在 `pending` 修改申请 → `409 change_request_pending`；缺幂等键 → `400 idempotency_key_required` |
| GET /api/admin/settlements | admin | `?userId=&from=&to=&includeUndone=1&limit=&cursor=` | `200 Paged<SettlementRecord>`，按 `createdAt DESC, id DESC` 排序；默认含已撤销条目（`includeUndone=0` 可隐藏） |
| GET /api/admin/settlements/:id | admin | — | `200 SettlementDetailResponse`；不存在 → `404 not_found` |
| POST /api/admin/settlements/:id/undo | admin | `UndoSettlementRequest`（`{reason?}`，可选 ≤ 500 字） | `200 {settlement: SettlementRecord}`；不存在 → `404 not_found`；已撤销 → `409 settlement_already_undone` |
| GET /api/me/settlements | 会话 | `?from=&to=&includeUndone=1&limit=&cursor=` | `200 Paged<SettlementRecord>`；仅返回包含 `caller.id` 明细行的结算，且每条记录的 `totals`、`byUser`、`byProject` **严格裁切为仅含 `caller.id` 本人**，绝不泄露同批次其他成员的姓名、工时或报销 |

- **时间区间与筛选口径**：
  - `from` / `to` 为 `YYYY-MM-DD` 闭区间，`from <= to` 且日历天数 ≤ `SETTLEMENT_MAX_RANGE_DAYS`（`366`），否则返回 `400 range_invalid`。
  - 工时记录归属日按账本时区 `ledgerTimezone` 取 `localDate(entry.startedAt, ledgerTimezone) ∈ [from, to]`，仅计 `status === 'closed'` 的记录（`open` 与 `void` 不参与结算，预览返回 `openEntryCount` 供 UI 提示「区间内有未下班打卡」）。
  - 报销记录按 `expenseDate ∈ [from, to]`，仅计 `status === 'approved'` 的记录（`submitted` / `rejected` / `void` 不参与结算，预览返回 `pendingReimbursementCount` 供 UI 提示）。
  - `userIds?: Id[]`：留空或省略表示区间内所有有可结/已结条目的成员；传入时仅处理指定成员。
  - `projectIds?: Id[]` 与 `includeUnassignedProject?: boolean`：仅过滤工时记录；`projectIds` 留空/省略时涵盖全部项目（含 `projectId === null` 的历史未分项目记录）；传入 `projectIds` 时默认 `includeUnassignedProject = false`，显式传 `true` 时一并包含未分项目工时。报销记录无 `projectId`，按 `userIds` 归属成员汇总。
  - `choices?: SettlementUserChoice[]`：按成员细粒度勾选；每个成员含 `projects?: {projectId: Id | null, includeRegular: boolean, includeOvertime: boolean}[]` 与 `includeReimbursements?: boolean`（缺省均按 `true` 处理，即默认全选未结项）。
  - **多币种报销汇总**：`reimbursementByCurrency` / `withheldReimbursementByCurrency` / `settledReimbursementByCurrency` 均为 `Record<string, number>`（key 为 ISO 4217 大写币种代码如 `"GBP"`，value 为整数 `amountMinor`），**绝不跨币种直接相加**。

### 3. 已结标记、锁定校验与撤销重算规则

- **确认结算（单事务原子写入）**：
  - 在单个写事务内重新查询并锁定满足条件的未结 `time_entries` 与 `reimbursements`：
    - 若筛选后无任何未结条目 → `409 settlement_empty`。
    - 若任一待结条目存在 `status = 'pending'` 的修改申请 → `409 change_request_pending`（前端可依据预览中的 `pendingChangeRequestCount` 提前提醒管理员先处理审批）。
  - 写入 `settlements`、`settlement_time_entry_lines`、`settlement_reimbursement_lines`，更新对应记录的 `settled_at` 与 `settled_by_settlement_id`，并在同一事务内追加审计日志 **`settlement.confirmed`**（`targetKind = 'settlement'`，`targetId = settlement.id`）。
- **已结条目锁定（`409 record_settled`）**：
  - 一旦某条 `time_entry` 或 `reimbursement` 处于已结状态（`settled === true`）：
    - `TimeEntry.canDirectEdit` 必须为 `false`。
    - 以下所有变更入口均拒绝并返回 **`409 record_settled`**（`details: { targetKind, targetId, settlementId }`）：
      - 员工：`PATCH /api/time-entries/:id`、`POST /api/time-entries/:id/self-void`、`POST /api/change-requests`
      - 管理员：`PATCH /api/admin/time-entries/:id`、管理员作废工时、`PATCH /api/admin/reimbursements/:id`、`POST /api/admin/reimbursements/:id/reject`、`POST /api/admin/change-requests/:id/approve`
  - 如确需修改已结记录，管理员须先撤销对应结算，解锁后再修改。
- **单条撤销（严禁旧快照覆盖）**：
  - `POST /api/admin/settlements/:id/undo` 在单事务内执行：
    1. 条件更新 `settlements` 设置 `undone_at = serverNow`、`undone_by = caller.id`、`undo_reason`（`WHERE id = ? AND undone_at IS NULL`，受影响行数为 0 时返回 `409 settlement_already_undone`）。
    2. 取出本次结算涉及的全部 `time_entry_id` 与 `reimbursement_id`，**逐条按剩余有效结算行（`settlements.undone_at IS NULL`）重新计算** `settled_at` 与 `settled_by_settlement_id`：存在其他有效结算行则写入该有效结算的 ID 与时间，否则清空为 `null`（自动解锁）。**严禁**依赖撤销前缓存的旧快照做回滚覆写。
    3. 同一事务内追加审计日志 **`settlement.undone`**（`targetKind = 'settlement'`，`targetId = settlement.id`）。
  - 已撤销的结算保留在历史列表中（带 `undoneAt` / `undoneBy` / `undoReason`），不可再次撤销或导出（均返回 `409 settlement_already_undone`）。

### 4. 流式 ZIP + `.xlsx` 导出规范

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/admin/exports/settlement.zip | admin | `SettlementExportRequest`（同预览请求，附加可选 `locale`） | `200 application/zip` 流式响应；文件名 `settlement-<from>-to-<to>.zip`；非法区间 → `400 range_invalid` |
| GET /api/admin/settlements/:id/export.zip | admin | `?locale=` | `200 application/zip` 流式响应；仅导出该次结算实际纳入的条目与原件；文件名 `settlement-<id>-<from>-to-<to>.zip`；不存在 → `404 not_found`；已撤销 → `409 settlement_already_undone` |
| POST /api/me/exports/settlement.zip | 会话 | `SettlementExportRequest`（服务端强制 `userIds = [caller.id]`） | `200 application/zip` 流式响应；仅含本人记录与原件；文件名 `my-timesheet-<from>-to-<to>.zip` |
| GET /api/me/settlements/:id/export.zip | 会话 | `?locale=` | `200 application/zip` 流式响应；仅含该次结算中 `caller.id` 本人的切片与原件；若该结算不含本人行 → `404 not_found`；已撤销 → `409 settlement_already_undone` |

- **传输与响应头**：
  - `Content-Type: application/zip`
  - `Content-Disposition: attachment; filename="<ascii>"; filename*=UTF-8''<utf8>`（RFC 5987）
  - `Cache-Control: no-store`
  - 服务端流式输出（禁止把大体积原件全部缓存在内存）；图片与 PDF 原件使用 ZIP `STORE`（不重复压缩）。
- **ZIP 包目录结构与编号规则**：
  1. `settlement.xlsx`（5 张工作表，列顺序冻结）：
     - **`结算总表`**：导出区间、`ledgerTimezone`、结算 ID / 确认时间 / 确认人 / 备注（单次结算导出时）、日历天数、成员数、正常工时合计（小时）、加班工时合计（小时）、总工时合计（小时）、按币种分列的已批报销合计与未结报销合计；下方附**按成员汇总表**（成员、职位、出勤天数、正常工时、加班工时、总工时、未结工时、已批报销分币种、未结报销分币种）。
     - **`项目明细`**：按 `(成员, 项目)` 分行（`projectId === null` 显示「未分项目」），含记录数、出勤天数、含正常班（是/否）、正常工时、含加班（是/否）、加班工时、本次结算工时、未结工时、此前已结工时。
     - **`每日明细`**：按 `(日期, 成员, 项目)` 汇总，含日期、成员、项目、时段数、正常工时、加班工时、总工时、打卡照片路径列、备注摘要。
     - **`时段明细`**：逐条列出已关闭工时，含编号（`TYYYYMMDD-NN`，按日期与 `startedAt` / `id` 升序递增）、日期、成员、项目、开始/结束（`ledgerTimezone` `HH:MM`）、时长（分钟与小时）、类型（正常 / 加班）、来源（打卡 / 补录 / 管理员）、结算状态（已结 / 未结）、结算 ID、备注、打卡照片路径（`attachments/TYYYYMMDD-NN-a.<ext>`）、修改记录附件路径（`attachments/VYYYYMMDD-NN-a.<ext>`）。
     - **`报销明细`**：逐条列出已批准报销，含编号（`RYYYYMMDD-NN`，按 `expenseDate ASC, id ASC` 排序）、报销日期、成员、类目、币种、金额（十进制主单位，如 `12.50`）、说明、结算状态（已结 / 未结）、结算 ID、收据路径（`receipts/RYYYYMMDD-NN-a.<ext>; ...`）、修改记录附件路径（`attachments/...`）。
  2. `receipts/`：报销收据原件，命名 `RYYYYMMDD-NN-<letter><ext>`（`a`..`j` 对应最多 10 份，扩展名按 `files.mime` 魔数结果映射为 `.jpg`/`.png`/`.webp`/`.heic`/`.heif`/`.gif`/`.bmp`/`.avif`/`.pdf`）。
  3. `attachments/`：工时打卡照片（`TYYYYMMDD-NN-<letter><ext>`）及关联修改记录/修改申请凭证附件（`VYYYYMMDD-NN-<letter><ext>`），同样保留魔数验证扩展名。
  4. `missing-files.txt`：仅当磁盘上缺少某些引用文件时自动附加清单，列出缺失的 `zipPath` 与原记录编号，**不中断整包导出**。

### 5. 新增错误码与审计动作

- **新增错误码**（均 `409`）：
  - `record_settled`（409）：试图修改、作废、驳回或申请修改已结算锁定的工时/报销记录。
  - `settlement_empty`（409）：确认结算时当前筛选与勾选下没有任何未结可结算条目。
  - `settlement_already_undone`（409）：对已撤销的结算再次执行撤销或导出。
- **新增审计动作**（`AUDIT_ACTIONS` 由 61 项增至 **63** 项）：
  - `settlement.confirmed`（`targetKind = 'settlement'`）
  - `settlement.undone`（`targetKind = 'settlement'`）

### 6. 前端 5 语文案与设置指南同步要求

- 全 5 语种（`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur` 含 RTL）补齐结算页（范围/成员/项目筛选、预览、按成员×项目勾选正常/加班/报销、确认结算、结算历史、撤销弹窗、已结锁定标签）与导出入口文案。
- 严禁出现开发者内部术语、中点 `·` 与「确定」（确认按钮用「确认结算」/「保存」等）；锁定的已结记录直接隐藏或禁用编辑/删除/申改按钮并给出清晰提示「该记录已结算锁定」。
- 同步更新 `client/src/app/guideCopy.ts`：
  - **管理员指南**：新增「结算与导出」说明（按范围/成员/项目预览并勾选结算、已结自动锁定防误改、撤销结算解锁、一键下载 ZIP 结算包）。
  - **成员指南**：补充说明本人的结算记录查看、已结记录锁定不可再改，以及导出本人时间范围内的工时与报销 ZIP 包。
---

## v2.7.1 增量契约：成员自助结算权限与管理员选人边界

本节在 v2.7 之上向后兼容增量扩展，**不修改**任何 v2.7 既有路由、错误码、审计动作总数（`AUDIT_ACTIONS` 维持 63 项）或表结构。

### 1. 角色权限矩阵（管理员 vs 普通成员）

- **管理员（`admin`）**：结算预览、确认、列表、详情、撤销与 ZIP 导出均支持**单选、多选或全选所有成员**（`userIds` 省略或空数组 `[]` 表示区间内全部有记录成员；传非空 `userIds` 表示仅处理所选成员）。
- **普通成员（`employee`）**：只能查看、预览、安排结算与导出**本人**记录；后端对所有 `/api/me/*` 接口**强制锁定 `userIds = [caller.id]`**（忽略请求体中任何其他 `userIds`，并将 `choices` 过滤为仅含 `caller.id`）；调用任何 `/api/admin/*` 接口仍统一返回 `404 not_found`。

### 2. 新增成员自助结算接口

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/me/settlements/preview | 会话 | `SettlementPreviewRequest`（服务端强制 `userIds = [caller.id]`） | `200 SettlementPreviewResponse`（纯只读不落库，仅含本人切片）；非法日期或区间 > 366 天 → `400 range_invalid` |
| POST /api/me/settlements | 会话 | `ConfirmSettlementRequest` + `Idempotency-Key` 头（服务端强制 `userIds = [caller.id]`） | `201 {settlement: SettlementRecord}`（`createdBy = caller.id`，仅纳入本人未结条目，同事务写 `settlement.confirmed` 审计日志）；无可结条目 → `409 settlement_empty`；存在待审修改申请 → `409 change_request_pending`；缺幂等键 → `400 idempotency_key_required` |
| GET /api/me/settlements/:id | 会话 | — | `200 SettlementDetailResponse`（`totals`、`byUser`、`byProject`、`timeEntryIds`、`reimbursementIds` 严格裁切为仅含 `caller.id` 本人）；不存在或该结算不含本人明细行 → `404 not_found` |
| POST /api/me/settlements/:id/undo | 会话 | `UndoSettlementRequest`（`{reason?}`，可选 ≤ 500 字） | `200 {settlement: SettlementRecord}`（复用 v2.7 原子撤销与按剩余有效结算行重算逻辑，同事务写 `settlement.undone` 审计日志）；不存在或不含本人行 → `404 not_found`；**非本人发起或包含其他成员行 → `403 forbidden`**；已撤销 → `409 settlement_already_undone` |

### 3. 成员撤销边界与 `SettlementRecord.canUndo`

- **撤销权限硬规则**：普通成员**仅可撤销本人发起且仅含本人的结算**（同时满足 `settlements.created_by === caller.id` 且该结算在 `settlement_time_entry_lines` 与 `settlement_reimbursement_lines` 中不包含任何 `user_id !== caller.id` 的明细行）。管理员发起的结算（无论单人或多人）对普通成员保持只读，仅可查看本人切片与下载本人 ZIP，防止误撤他人记录。
- **便捷标识 `SettlementRecord.canUndo?: boolean`**：可选向后兼容字段，由服务端按调用者角色与上述规则计算返回：
  - `/api/admin/settlements*`：`undoneAt === null`。
  - `/api/me/settlements*`：`undoneAt === null && createdBy === caller.id && !containsOtherUsers`。
  - 前端据此决定是否渲染长按「撤销」按钮，避免因 `byUser` 已裁切而误判多人批次。

### 4. 前端交互边界与 5 语指南同步

- **管理员「指定成员」空选保护**：管理员切到「指定成员」模式但勾选人数为 `0` 时，前端必须禁用预览/确认结算/导出按钮并给出明确提示（引导至少选择 1 位成员），**严禁**在「指定成员」模式下静默回落为全员。
- **成员自助视图**：成员从 `#/records` 进入 `#/settlements` 后，开放本人的待结算预览、项目/报销勾选、长按确认结算与导出 ZIP，不渲染成员选择器与按人明细；历史列表仅对 `canUndo === true` 的条目展示长按撤销按钮。
- **5 语指南同步**：更新 `client/src/app/guideCopy.ts` 中 5 语种（`zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur` 含 RTL）的成员指南，补充本人自助结算与「仅可撤销本人发起的个人结算」说明；保持零开发者术语、零中点 `·`、零「确定」。
---

## v2.7.2 增补：结算详情页内联明细与收据附件（向后兼容）

为消除结算详情页（`#/settlements/:id`）的 N+1 查询并支持直接预览/下载报销收据与 PDF，在现有 `GET /api/admin/settlements/:id` 与 `GET /api/me/settlements/:id` 的 `SettlementDetailResponse` 上向后兼容追加两项可选数组（原 `settlement`、`timeEntryIds`、`reimbursementIds` 不变；不新增路由；`AUDIT_ACTIONS` 维持 63 项）：

1. **`timeEntries?: SettlementDetailTimeEntry[]`**（按 `date DESC, startedAt DESC, id DESC` 排序）：
   - 字段：`id`、`userId`、`userDisplayName`、`projectId`（`Id | null`）、`projectName`（`string | null`）、`date`、`startedAt`（`IsoMinute | null`）、`endedAt`（`IsoMinute | null`）、`durationMinutes`、`isOvertime`、`note`（`string | null`）。
2. **`reimbursements?: SettlementDetailReimbursement[]`**（按 `expenseDate DESC, id DESC` 排序）：
   - 字段：`id`、`userId`、`userDisplayName`、`expenseDate`、`category`、`currency`、`amountMinor`、`description`、`receiptFileId`（`Id | null`，首份兼容）、`receiptCount`、`receipts: Array<{ id, mime, sizeBytes }>`（图片与 PDF 均经现有 `GET /api/files/:id` 预览下载）。
3. **权限裁切**：
   - `GET /api/me/settlements/:id` 的 `timeEntries` 与 `reimbursements`（含 `receipts`）**严格按 `caller.id` 裁切**，绝不泄露同批次其他成员的明细或凭证；若该结算不含本人行，仍返回 `404 not_found`。

---

## v2.8 增量契约：个人默认/按项目自定义工作时间与一键分割加班时段

本节在 v2.7.2 之上向后兼容增量扩展，新增 2 个错误码（`409 entry_still_open`、`409 split_not_needed`）与 2 个审计动作（`work_schedule.updated`、`time_entry.overtime_split`，`AUDIT_ACTIONS` 由 63 增至 65 项）。

### 1. 去项目级工作时间配置（不变式）

- `projects` 表与 `Project` 响应结构**不包含**项目级默认工作时间字段（仅保留 `id`、`name`、`description`、`status`、`memberIds`、`createdBy`、`createdAt`、`updatedAt`）。
- 工作时间配置完全归属员工个人，不同员工对同一项目可设置不同班次，互不影响；历史工时记录、已结算批次与导出 ZIP 不受任何影响。

### 2. 个人默认班次与按项目自定义覆盖

#### 2.1 数据模型与生效优先级

- `WorkSchedule`：`{ startTime, endTime, workdays }`
  - `startTime`、`endTime`：24 小时制 `HH:MM`（`00:00`–`23:59`），`startTime !== endTime`；允许 `endTime < startTime` 表示跨午夜班次。
  - `workdays`：非空、升序去重的 ISO 星期数组（`1` = 周一 … `7` = 周日），默认 `[1, 2, 3, 4, 5]`。
  - 非法格式、起止相等或空 `workdays` → `422 validation_failed`。
- **系统兜底（`SYSTEM_DEFAULT_WORK_SCHEDULE`）**：`{ startTime: "09:00", endTime: "18:00", workdays: [1, 2, 3, 4, 5] }`。
- **生效解析优先级**（`scheduleSource`: `"project_override" | "user_default" | "system_fallback"`）：
  1. 个人 × 项目覆盖（当记录存在 `projectId` 且该员工为该项目配置了自定义班次）；
  2. 个人默认班次（`project_id = ""`）；
  3. 系统兜底（`09:00–18:00`，周一至周五）。

#### 2.2 存储表 `user_work_schedules`

- 主键 `(user_id, project_id)`：`project_id = ""` 表示个人默认班次，非空 `project_id` 表示个人对该项目的自定义覆盖。
- 列：`user_id`、`project_id`、`start_time`、`end_time`、`workdays_json`、`updated_at`（UTC ISO-8601）。按 `user_id` 严格隔离，成员间不可互查或互改。

#### 2.3 个人工作时间 API

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| GET /api/me/work-schedule | 会话 | — | `200 WorkScheduleResponse`（`{ defaultSchedule, systemFallback, projectOverrides }`，仅返回 `caller.id` 本人配置） |
| PUT /api/me/work-schedule | 会话 | `UpdateWorkScheduleRequest`（`{ schedule: WorkSchedule \| null }`，`null` 清空个人默认并回落系统兜底） | `200 WorkScheduleResponse`（同事务写 `work_schedule.updated`）；非法班次 → `422 validation_failed` |
| PUT /api/me/work-schedule/projects/:projectId | 会话 | `UpdateProjectWorkScheduleRequest`（`{ schedule: WorkSchedule }`） | `200 WorkScheduleResponse`（同事务写 `work_schedule.updated`）；项目不存在 → `404 not_found`；普通成员未被分配该项目 → `403 project_not_assigned`；项目已归档 → `409 project_archived`；非法班次 → `422 validation_failed` |
| DELETE /api/me/work-schedule/projects/:projectId | 会话 | — | `200 WorkScheduleResponse`（幂等删除本人该项目覆盖，恢复「沿用个人默认」，有变更时写 `work_schedule.updated`）；项目不存在 → `404 not_found` |

### 3. 一键分割加班时间段

| 方法 路径 | Role | 请求 | 响应 / 错误 |
|---|---|---|---|
| POST /api/time-entries/:id/split-overtime | 会话 | `SplitOvertimeRequest`（`{ dryRun?, expectedVersion? }`） | `200 SplitOvertimeResponse`（`{ dryRun, sourceEntryId, effectiveSchedule, scheduleSource, segments, entries? }`） |

#### 3.1 切分算法与跨午夜规则

- 按 `ledgerTimezone` 与 `(entry.userId, entry.projectId)` 解析出的 `effectiveSchedule` 切分 `[startedAt, endedAt]`：
  - 工作日班次内时段标 `isOvertime: false`（`kind: "regular"`）；班次前早到时段标 `isOvertime: true`（`kind: "early_overtime"`）；班次后晚退时段标 `isOvertime: true`（`kind: "late_overtime"`）。
  - 非工作日（班次起始本地星期不在 `workdays` 内）整段标 `isOvertime: true`（`kind: "non_workday_overtime"`）。
  - 支持 `endTime < startTime` 跨午夜班次及跨午夜打卡记录，可拆为 2–3 段连续不重叠子段。
  - 每段 `durationMinutes >= 1`，总分钟数严格守恒（`sum(segment.durationMinutes) === originalDurationMinutes`）。
- 若记录未越过班次边界、切分结果少于 2 段（例如全部在正常班次内或已全段为同类型加班）→ `409 split_not_needed`。

#### 3.2 锁定、权限与并发校验

- 记录不存在、已软删、或非管理员操作他人记录 → `404 not_found`。
- 进行中未结束打卡（`endedAt === null`）→ `409 entry_still_open`。
- 已结算锁定（`settledAt !== null`）→ `409 record_settled`（严禁分割；前端同步隐藏按钮并保持已结锁定提示）。
- 存在待审批修改申请 → `409 change_request_pending`。
- `expectedVersion` 与当前版本不匹配 → `409 version_conflict`。
- **往日记录权限边界（与 v2.6 一致）**：
  - 管理员可直接执行任意未结已结束记录的分割；
  - 普通成员可直接执行**当日记录**（按 `ledgerTimezone` 判定与 `serverNow` 同日，同 v2.6 `canDirectEdit`）的分割；
  - 普通成员对**非当日记录**执行真实分割（`dryRun !== true`）→ `409 direct_edit_not_allowed`（`dryRun: true` 预览仍放行，供前端展示拆分预览并引导走现有修改申请流程）。

#### 3.3 单事务原子性、归属规则与审计日志

- `dryRun: true` 为纯只读预览，不写库、不写审计，返回 `segments`（不含 `entries`）。
- `dryRun` 为 `false` 或省略时，在**单个数据库事务**内完成：
  1. 原记录原地更新为主段（优先保留 `regular` 段，否则保留第一段），`version + 1`，**原 `projectId`、`note` 与全部已上传 `photoIds` 归属主段**（不重复复制媒体文件）；
  2. 其余 1–2 个加班子段作为新 `time_entries` 行插入（同 `userId`、`projectId`、`note`，`isOvertime: true`，`photoIds: []`，`version: 1`）；
  3. 写入 1 条 `time_entry.overtime_split` 审计日志（`targetKind: "time_entry"`，`targetId: sourceEntryId`，`before` 含原记录快照，`after` 含全部结果记录 ID 与分段明细）。
- 打卡页（`ClockPage.ts`）与记录详情页（`RecordsPage.ts`）共用同一后端接口：打卡结束落库拿到 `entry.id` 后，预览调 `dryRun: true`，确认「执行分割」调 `dryRun: false`。

### 4. 5 语与 `ur` RTL 同步要求

- 个人设置「我的工作时间」及打卡/记录页「一键分割加班」文案覆盖 `zh-CN`、`zh-HK`、`en-GB`、`hi`、`ur`（同步更新 `client/src/app/guideCopy.ts` 成员指南）。
- 所有时间段文本（如 `09:00 – 18:00`）显式加 `dir="ltr"` 防 `ur` RTL 反转；全站保持零 `·`、零「确定」、零开发术语。


## v2.8.2 — Member × Project Pay Rates, Settlement Amounts, Reimbursement Review & Settled Badges

### 1. Reimbursement Status Normalization & Admin Self-Review
- `POST /api/reimbursements` writes `status = "submitted"` (never `"pending"`).
- `GET /api/reimbursements?status=submitted` and `POST /api/settlements/preview` normalize any legacy database rows with `status = "pending"` to `"submitted"`.
- `POST /api/admin/reimbursements/:id/decision` allows an admin to approve or reject their own submitted reimbursements, recording `reimbursement.approved` / `reimbursement.rejected` in the audit log as usual.

### 2. Member × Project Pay Rates & Approval Flow
- Dimension: `(userId, projectId)` stored in `user_project_pay_rates`.
- Fields (`UserProjectPayRate`): `payType: "daily" | "hourly"`, `dailyRateMinor: number | null`, `hourlyRateMinor: number | null`, `overtimeHourlyRateMinor: number | null` (independent overtime hourly rate, aligned with Worklog), `currency: string` (ISO 4217 uppercase, default `"GBP"`).
- Validation:
  - `payType === "daily"` requires `dailyRateMinor` as a non-negative integer and `hourlyRateMinor === null`.
  - `payType === "hourly"` requires `hourlyRateMinor` as a non-negative integer and `dailyRateMinor === null`.
  - `overtimeHourlyRateMinor` is either `null` or a non-negative integer.
  - `currency` is a 3-letter uppercase ISO 4217 code (default `"GBP"`).
- Endpoints:
  - `GET /api/me/pay-rates` → `200 MyPayRatesResponse` (`{ rates, pendingRequests }`).
  - `POST /api/me/pay-rate-requests` (`CreatePayRateRequestBody`) → `201 { request: PayRateRequest }`. Member submits a rate change for admin approval (`409 pay_rate_request_pending` if an open pending request already exists for the same `(userId, projectId)`). Audit action: `pay_rate.requested`.
  - `GET /api/admin/users/:userId/pay-rates` → `200 AdminUserPayRatesResponse`.
  - `PUT /api/admin/users/:userId/projects/:projectId/pay-rate` (`AdminSetPayRateRequest`) → `200 { rate: UserProjectPayRate }`. Admin sets or updates directly. Audit action: `pay_rate.updated`.
  - `DELETE /api/admin/users/:userId/projects/:projectId/pay-rate` → `204 No Content` (removes configured rate). Audit action: `pay_rate.updated`.
  - `GET /api/admin/pay-rate-requests?status=pending|approved|rejected|all` (default `pending`) → `200 PayRateRequestListResponse`.
  - `POST /api/admin/pay-rate-requests/:id/decision` (`PayRateRequestDecisionBody`) → `200 PayRateRequestDecisionResponse` (`{ request, rate }`). When `decision === "approved"`, atomically upserts `user_project_pay_rates` and logs `pay_rate.approved`; when `"rejected"`, logs `pay_rate.rejected` (`409 pay_rate_request_already_decided` if already decided).

### 3. Settlement Preview & Snapshot Amount Fields
Additive optional fields on both `SettlementSummaryTotals` and `SettlementUserRow` (all currency maps use integer minor units and never sum across currencies; pre-v2.8.2 historical snapshots without these fields remain valid):
- `regularPayByCurrency?: CurrencyMinorTotals` — `daily`: `dailyRateMinor` per distinct worked calendar day on that project with regular time; `hourly`: `Math.round(regularMinutes * hourlyRateMinor / 60)`.
- `overtimePayByCurrency?: CurrencyMinorTotals` — `Math.round(overtimeMinutes * overtimeHourlyRateMinor / 60)` when `overtimeHourlyRateMinor != null`.
- `pendingReimbursementByCurrency?: CurrencyMinorTotals` (and `pendingReimbursementCount?: number` on `SettlementUserRow`) — submitted/pending reimbursements in range; **display-only and never included in `totalPayableByCurrency`**.
- `totalPayableByCurrency?: CurrencyMinorTotals` — `regularPayByCurrency + overtimePayByCurrency + reimbursementByCurrency` per currency.
- `hasMissingRate?: boolean` — `true` when at least one selected regular/overtime entry lacks a configured rate; UI renders an explicit "Rate not set" ("未设费率") indicator instead of silently displaying `£0.00`.

### 4. Settled Badges on Daily Records & Reimbursements
- Existing `TimeEntry` (clock endpoints, `GET /api/time-entries`, `GET /api/time-entries/:id`) and `Reimbursement` (`GET /api/reimbursements`) responses already carry `settled: boolean`, `settledAt: IsoMinute | null`, and `settlementId: Id | null`, including historical records imported from `worklog.db`. Clients render the `已结算` badge directly from `settled === true`.


### 5. Server Probe (`GET /api/probe`)
- **Purpose**: Allows mobile shells and clients to verify a user-supplied domain or `IP[:port]` before connecting and display the server version.
- **Auth & Headers**:
  - Unauthenticated (`GET` only, no session or CSRF required).
  - Response sets `Cache-Control: no-store`.
  - Allows cross-origin probing from client shells (`Access-Control-Allow-Origin: *`, read-only metadata only, no credentials).
- **Response** (`200 application/json`, `ProbeResponse`):
  ```json
  {
    "service": "client-timesheet",
    "ok": true,
    "version": "2.8.2",
    "apiVersion": "2.8.2"
  }
  ```
- **Security & Client Validation**:
  - Never includes secrets, hostnames, internal IPs, user counts, or database details.
  - Clients validate `service === "client-timesheet" && ok === true` (via `isProbeResponse`). A 200 response from a different service (missing or mismatched `service`) is treated as "not a client-timesheet server"; network/timeout/non-200 errors are treated as "unreachable".

---

## v2.9 增补：展示页密码锁与范围 ZIP 导出（防滥用）

面向 `/s/:token` 公开展示页补齐可选访问密码锁、解锁防爆破、范围 Excel + 凭证 ZIP 导出与并发/限频保护。

### 1. 管理端创建与编辑（`/api/share-pages`）

- `POST /api/share-pages` 与 `PATCH /api/share-pages/:id` 新增可选请求字段：
  - `password?: string | null`：可选访问密码，长度 4–128 个 Unicode 码点；服务端使用 OWASP Argon2id（`m=19456, t=2, p=1`）哈希存库，**永不回传明文或哈希**。`PATCH` 传 `null` 或 `""` 表示清除密码；不满足长度或类型要求返回 `422 validation_failed {field:'password'}`。
  - `allowExport?: boolean`：是否允许访客下载范围 ZIP，默认 `true`；非布尔值返回 `422 validation_failed {field:'allowExport'}`。
- `GET /api/share-pages`、`POST /api/share-pages`、`PATCH /api/share-pages/:id` 及解锁后的 `GET /api/share/:token`（`page` 对象）均返回 `hasPassword: boolean` 与 `allowExport: boolean`。
- 每次设密、改密或清密都会递增该展示页的 `password_version`，使此前签发的所有解锁 Cookie 立即失效；撤销或删除展示页同样立即失效。

### 2. 锁态零泄漏拦截

- 对未知、已撤销、已删除或已过期的 token，所有 `/api/share/:token*` 端点均先统一返回 `404 not_found`（不泄露 token 是否存在或是否上锁）。
- 对有效且 `hasPassword === true`、但请求未携带有效解锁 Cookie 的展示页，`GET /api/share/:token`、`GET /api/share/:token/photos/:photoId`、`GET /api/share/:token/export.zip` 统一返回 `401`（零业务数据、零标题/成员/日期泄漏）：
  ```json
  {
    "error": { "code": "share_password_required", "message": "该展示页已加密，请输入访问密码" },
    "locked": true
  }
  ```

### 3. 展示页解锁（`POST /api/share/:token/unlock`）

- 请求体：`{ "password": "..." }`。
- 成功（或该展示页未设密码）返回 `200 { "ok": true, "unlocked": true }`；已上锁时签发 HMAC-SHA256 签名 Cookie：
  - 名称：`share_u_<tokenHash前16位>`；
  - 属性：`Path=/; HttpOnly; SameSite=Lax; Max-Age=<秒>`，生产环境附加 `Secure`；
  - 绑定字段：版本号 `v1` + `token_hash` 前 16 位 + 当前 `password_version` + 过期时间戳（最长 12 小时，且不超过展示页自身 `expiresAt`）。
- 密码错误返回 `401 { "error": { "code": "invalid_share_password", "message": "访问密码错误" } }`，记录审计动作 `share.unlock_failed`（含按 `TRUSTED_PROXIES` 解析的客户端真实 IP）。
- **防暴力破解**：按 `(IP, token)` 统计 15 分钟滑动窗口内失败次数，达到 **5 次** 后返回 `429`（并附 `Retry-After` 响应头）：
  ```json
  {
    "error": { "code": "rate_limited", "message": "尝试次数过多，请稍后再试", "retryAfter": 900 }
  }
  ```
  解锁成功后立即清除该 `(IP, token)` 的失败记录。

### 4. 范围 Excel + 凭证 ZIP 导出（`GET /api/share/:token/export.zip`）

- **流式响应**：`200 application/zip`，带 `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`。
- **严格范围隔离**：只包含展示页选定的日期区间 `[from, to]`、成员列表（`userIds`）与项目筛选（`projectIds`，未设则含全部项目）内的 `closed` 工时记录与已审批报销，严禁越权带出范围外的任何记录或凭证文件。
- **ZIP 内容**：
  - `share.xlsx`：`汇总` 工作表 + 当前展示页范围内**每位成员独立子工作表**（工作表名做 Excel 31 字符截断、非法字符清洗与重名去重），含各成员范围内的工时、加班、已审批报销、小计及对应附件相对路径；
  - `receipts/`：仅当展示页 `showPhotos === true` 时打包范围内工时照片（`receipts/T<YYYYMMDD>-<序号>-<后缀>.<ext>`）与已审批报销凭证（`receipts/R<YYYYMMDD>-<序号>-<后缀>.<ext>`）；若磁盘缺失个别文件，写入 `missing-files.txt` 清单而不中断流。
- **开关控制**：当 `allowExport === false` 时返回 `403 { "error": { "code": "share_export_disabled", "message": "该展示页未开启导出功能" } }`。
- **防导出滥用**：
  - 按 `(IP, token)` 10 分钟滑动窗口限频 **5 次**；
  - 全局并发导出上限 **4**（RAII 守卫在 ZIP 流结束后释放，并发满时返回 `429`，`Retry-After: 5`）；
  - 超限均返回 `429 rate_limited`（带 `error.retryAfter` 与 `Retry-After` 头）；
  - 每次成功进入导出流记审计动作 `share.exported`。

### 5. 安全响应头

- 所有 `/api/share/:token*` 响应（含 `200`、`401`、`403`、`429` 与 `export.zip` 流）均携带 `Cache-Control: no-store` 与 `X-Robots-Tag: noindex, nofollow`。

---

## v2.10 增补：报销分类与双凭证增量契约 + 单员工 `.xlsx` 模板导出规范

### 1. 报销分类、交通结构化字段与财务原因硬校验

- **枚举兼容**：沿用既有 `ReimbursementCategory`（`transport` / `meals` / `lodging` / `supplies` / `other` / `charging` / `fuel`），不破坏线上 wire 值；UI 文案可将 `supplies` 展示为「临时采购 / 办公用品」并提示填写「采购物品 + 原因」。
- **具体原因硬校验（`description`）**：
  - 所有新提交报销（`POST /api/reimbursements`）及修改 `description` 的 `PATCH` / 变更申请，要求 `.trim()` 后长度 **4–500 Unicode 字符**（拒绝空白或 1–3 字敷衍文本）；不合法返回 `422 validation_failed { field: "description" }`。
  - 既有历史记录读取、结算与导出保持 100% 向后兼容，不回溯拦截。
- **交通类结构化字段（仅 `category === "transport"` 必填）**：
  - `transportMode`: `"train" | "flight" | "taxi" | "bus" | "subway" | "ferry" | "car_rental" | "parking" | "toll" | "other"`；
  - `transportFrom`: 出发地（`.trim()` 后 `1..=120` 字符）；
  - `transportTo`: 终点（`.trim()` 后 `1..=120` 字符）；
  - 非 `transport` 分类或历史旧记录统一返回 `null`；当新提交或编辑后有效分类为 `transport` 且任一字段缺失/超限时，返回 `422 validation_failed` 并标明对应 `field`（`transportMode` / `transportFrom` / `transportTo`）。

### 2. 双凭证槽（`ReceiptKind`）与向后兼容

- 新增 `ReceiptKind = "invoice" | "platform_screenshot" | "general"`：
  - `ReimbursementReceipt`（`Reimbursement.receipts[]`）新增可选字段 `kind?: ReceiptKind`，历史未分类凭证默认返回 `"general"`。
  - `CreateReimbursementRequest` 与 `ReimbursementDiff` 新增可选字段 `receiptItems?: Array<{ fileId: Id; kind: ReceiptKind }>`（上限 `REIMBURSEMENT_MAX_RECEIPTS = 10`，按 `fileId` 去重；存在时优先级高于 `receiptFileIds` 与 `receiptFileId`）。
- **交通类双凭证校验**：新提交 `category === "transport"` 时，须通过 `receiptItems` 至少附带 **1 份 `invoice`（Invoice 凭证）** 与 **1 份 `platform_screenshot`（平台截图）**，缺失任一槽位返回 `422 validation_failed { field: "receiptItems" }`。
- **其他分类**：`receiptItems` 可选；经 `receiptFileIds` / `receiptFileId` 传入的凭证默认归为 `kind: "general"`；`charging` / `fuel` 仍保留既有「至少 1 份凭证」校验。
- **主凭证兼容**：`receiptFileId` 与 `receipt` 继续镜像 `receipts[0]`（存在 `invoice` 时可置首，或保持提交顺序首项）。
- **导出呈现**：展示页 ZIP（`GET /api/share/:token/export.zip`）与结算导出在报销明细表增加 `交通方式`、`出发地`、`终点`、`原因说明` 列；`receipts/` 内按槽位命名（`R<YYYYMMDD>-<序号>-invoice-<后缀>.<ext>`、`R<YYYYMMDD>-<序号>-platform-<后缀>.<ext>`，普通凭证沿用 `R<YYYYMMDD>-<序号>-<后缀>.<ext>`）。

### 3. 单员工 `.xlsx` 模板导出规范（格式 100% 保留、金额全留空）

- **脱敏模板入仓红线**：
  - 模板工作表为 `月度工时`（`A1:J42`，42 行 × 10 列，20 处合并单元格），入仓前（如 `server-rs/assets/monthly-timesheet-template.xlsx`）必须先清空 `F2` 示例姓名及全部金额单元格值与公式，严禁将任何个人姓名提交到公开仓库。
- **所有金额单元格强制留空（清值且清公式，100% 保留原有边框、底色、字体、对齐、数字格式、列宽与行高）**：
  - 清空单元格：`B5`（日费/元）、`F5`（加班元/时）、`H5`（未返元/天）、`I7`（费用合计）、`I9:I39`（当日费用）、`I40`（合计行费用）、`B41`（出勤费）、`E41`（加班费）、`H41`（未返补贴）；`B2`（供应商）保持空白。
  - 原样保留所有非金额公式与配置：`D5=8`、`A9:A39`、`B9:B39`、`G9:G39`、`H9:H39`、`J9:J39`、`A7`、`C7`、`E7`、`G7`、`G40`、`H40`、`J40`。
- **动态填充映射（一人一月一表 `(employee, YYYY-MM)`）**：
  - `F2`：员工 `displayName`；
  - `H2`：年份整数（如 `2026`）；
  - `J2`：月份整数（`1..=12`）；
  - 每日行 `r = day + 8`（`9..=39`，对应当月 `1..=days_in_month` 日）：汇总该员工当日（按本地起算日期归组）范围内所有 `closed` 工时段：
    - `C{r}`（上班）：最早段本地开始时间，写 Excel 时间小数 `(hour * 60 + minute) / 1440.0`（保留 `hh:mm` 格式）；
    - `D{r}`（下班）：最晚段本地结束时间，写 Excel 时间小数 `(hour * 60 + minute) / 1440.0`；
    - `F{r}`（特殊情况）：若最晚段结束于次日且 `D{r} < C{r}`，填 `"跨夜"`；否则留空（若跨度 `>= 24h` 或次日 `D{r} >= C{r}` 亦留空，由模板 `J{r}` 公式自动提示 `请核对时间`）；
    - `E{r}`（休息(分钟)）：计算 `span = round((D{r} - C{r} + (跨夜 ? 1 : 0)) * 1440)`、`work = sum(durationMinutes)`、`break = max(0, span - work)`；`break > 0` 时写入整数分钟，否则留空，使模板公式 `G{r}` 自动算得精确 `work / 60`。
    - 无工时日期及月末后空行保持 `C{r}:F{r}` 空白。
- **跨月拆表与导出入口**：
  - 模板严格「一人一月一张表」；当导出区间 `[from, to]` 跨越多个自然月时，按 `(member, YYYY-MM)` 升序拆分为多张独立 `.xlsx` 文件，命名 `<safeDisplayName>-<YYYY-MM>.xlsx`（非法文件名字符清洗并去重）。
  - 单员工单月直出入口：`GET /api/admin/exports/employee-timesheet.xlsx?userId=<id>&month=YYYY-MM`（管理员）与 `GET /api/me/exports/timesheet.xlsx?month=YYYY-MM`（本人），返回 `200 application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`。
  - 展示页 ZIP（`GET /api/share/:token/export.zip`）：除 `share.xlsx`（汇总 + 每成员报销明细）与 `receipts/` 外，在 `timesheets/<safeDisplayName>-<YYYY-MM>.xlsx` 同步打包范围内每位成员每个涉及月份的模板工时表（严格遵循 `[from, to]`、`userIds`、`projectIds` 范围，零金额）。
