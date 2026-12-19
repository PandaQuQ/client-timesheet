# v2.0 架构 RFC：自研 Rust 后端、自研嵌入式数据库、自研前端引擎与原生移动端

状态：**草案，待评审**。本文只做方案设计，不改代码、不改契约、不建仓。建仓前需要 PandaQuQ 拍板的事项见 §8。

基准：`origin/main` `e989489`（已含 v1.11 个人偏好、历史日期筛选、UKSEV 动效、PWA）。契约文档 `docs/contract.md` 为 v1.13，sha256 前 12 位 `42ade3988dc0`。v1.13 后端（#77，迁移 v6）已验收，暂缓合入，等 v1.12 前端合完再合。

## 1. 背景与目标

### 1.1 启动前提

- v2.0 在 **v1.11–v1.14 全部上线并稳定运行后**启动，不打断 v1.x 的交付。
- 当前顺序：v1.12 前端 → #77 v1.13 后端 → v1.13 分项目前端 → v1.14 全站四语。v2.0 以 v1.14 上线后的 `main` 为起点，届时契约版本至少为 v1.14。

### 1.2 目标

1. **后端**：用 Rust 写成单个可执行文件，替换 Node 服务。
2. **数据库**：自研 Rust 嵌入式数据库，放在独立仓库，替换 SQLite（`node:sqlite`）。
3. **前端**：自研零依赖的细粒度响应式引擎，放在独立仓库，移除 `react` 和 `react-dom`。
4. **移动端**：v2.0 Release 同时发布 Android 原生 APK（兼容 HarmonyOS 4 及以前），并按需发布 HarmonyOS NEXT 的 ArkTS HAP。
5. **兼容**：对外 **100% 兼容 `docs/contract.md`**，包括路径、状态码、错误码、JSON 字段、Cookie、响应头和审计 action；现有数据**零丢失**迁移。

### 1.3 不做的事（Non-Goals）

- 不在 v2.0 中新增业务功能或修改契约字段。契约如需变化，仍按现有流程走 PR 和 PM 批准。
- 不做多节点、分布式或远程数据库；数据库仍是单机嵌入式。
- 不做重型 Rust→WASM 单页应用（原因见 §4.1）。
- 不改变部署形态：仍是单容器，数据放在可挂载的数据目录，前面接现有的隧道。

## 2. 独立仓库规划

按 PandaQuQ 的要求，前端引擎和数据库各自单独建仓，便于其他项目复用。

| 仓库 | 内容 | 候选名（待 PandaQuQ 拍板） |
|---|---|---|
| 仓 1：Rust 嵌入式数据库 | crate：WAL、页存储、B-Tree 索引、事务、快照、校验与迁移工具 | `rust-embed-db`、`panda-kv-db`、`ledger-store` |
| 仓 2：前端引擎 | TS 包：Signals、直接 DOM 挂载、keyed 列表、轻量路由 | `panda-signals`、`tiny-dom-engine`、`signal-dom` |

接入方式：

- **数据库仓**：主仓 `PandaQuQ/client-timesheet` 在 `Cargo.toml` 中按 **git tag + 精确版本**引用；如需本地联调，用 Cargo `[patch]` 指向本地路径。数据库仓不依赖主仓。
- **前端引擎仓**：发布为 npm 包或按 git tag 引用，主仓 `package.json` 锁定版本。引擎仓不依赖主仓，也不依赖任何运行时库。
- **依赖方向单向**：两个独立仓都不引用主仓代码，避免循环依赖。契约类型 `shared/contract.ts` 留在主仓。
- **版本策略**：两个独立仓都用语义化版本；破坏性变更升主版本，主仓升级时单独提 PR。
- **可见性与协议**：公开或私有、开源协议，建仓前由 PandaQuQ 决定（见 §8）。

## 3. 自研 Rust 嵌入式数据库

### 3.1 现网数据特征

现网是单节点、写少读多、低并发的小到中规模数据。`main` 上的迁移为 v1–v5；v1.13 的迁移 v6 在 #77 中，尚未合入。

| 迁移 | 名称 | 表与要点 |
|---|---|---|
| v1 | `m1_accounts_codes_mfa` | `users`（`email` 为 `UNIQUE COLLATE NOCASE`，`display_name_norm` 唯一，角色与状态 CHECK）、`sessions`（部分索引 `sessions_user_live`）、`registration_codes`、`user_totp`、`webauthn_credentials`、`recovery_codes`、`auth_challenges`、`auth_throttle`、`settings`、`audit_log`（触发器禁止 UPDATE/DELETE，只追加） |
| v2 | `m2_time_entries_reimbursements_change_requests` | `time_entries`（部分唯一索引 `time_entries_one_open`：每人最多一条 open；CHECK 约束时间与状态）、`files`（类型 CHECK，大小 ≤ 5 MiB）、`reimbursements`、`change_requests`（部分唯一索引：同一目标最多一条 pending）、`idempotency_keys` |
| v3 | `m4_share_pages` | `share_pages`（`token_hash` 唯一）、`share_page_users` |
| v4 | `v111_user_preferences` | `users` 加 `session_timeout_hours`、`locale` |
| v5 | `v112_clock_photos_and_share_links` | 重建 `time_entries`，`source` 增加 `'manual'`；新表 `time_entry_photos`；`share_pages` 加 `show_photos`、`token_enc` |
| v6（#77） | `v113_projects` | `projects`（`name_norm` 唯一）、`project_members`、`time_entries.project_id` 可空、`share_page_projects` |

迁移记录在 `schema_migrations(version, name, applied_at)`，启动时按版本顺序应用未执行的迁移。

数据库需要支持的能力：

- 主键、唯一约束、**部分唯一索引**（`WHERE` 条件索引）和普通二级索引；
- 外键（现网 `PRAGMA foreign_keys = ON`）与 CHECK 约束；
- 事务内的读改写，例如打卡、重叠检查、审计写入必须原子完成；
- 文本主键（ULID）、UTC ISO-8601 文本时间（字典序即时间序）、整数分钟；
- 按用户、时间范围、项目的范围扫描和联表查询（工时、汇总、审计日志、展示页）。

### 3.2 存储引擎

- **页存储**：固定大小页（建议 4 KiB 或 8 KiB，Phase 1 以基准测试决定），每页带校验和。
- **WAL（只追加日志）**：
  - 每次提交写入一帧或多帧，每帧带单调递增的 **LSN** 和 **CRC32C** 校验；
  - 提交记录写入并 `fdatasync`（或 `fsync`）成功后才向调用方返回成功；
  - 帧校验失败或写入不完整时，恢复过程截断到最后一个完整提交，之后的内容丢弃。
- **索引**：主键和二级索引都用 B-Tree；热点页放在内存页缓存中。部分索引按条件只收录满足条件的行。
- **快照与压缩**：定期把已提交状态写成快照（checkpoint），并把已包含进快照的 WAL 截断；压缩过程本身也要能在崩溃后恢复。
- **文件布局**：一个数据文件加一个 WAL 文件，放在 `DATABASE_PATH` 所在目录，权限与现网一致。

### 3.3 事务模型

- **ACID**：单写者、多读者。读者看到事务开始时的一致快照（MVCC 快照隔离），写者串行执行，语义对齐现网 SQLite WAL 模式。
- **写事务**：沿用现网「事务内检查再写入」的模式，例如同一用户的记录重叠检查、唯一约束冲突、幂等键写入和审计写入在同一事务中完成。
- **幂等**：`idempotency_keys` 的语义不变：相同 `(user_id, endpoint, key)` 且请求体相同返回第一次的响应；请求体不同返回 `422 idempotency_key_reuse`；只缓存 2xx，保留 24 小时。
- **审计只追加**：在存储层禁止对 `audit_log` 的 UPDATE 和 DELETE，等价于现网触发器。
- **约束错误映射**：唯一约束、外键和 CHECK 冲突必须映射到与现网相同的业务错误码，不能冒成 `500 internal_error`。
- **迁移**：保留版本号机制和 `schema_migrations` 表；迁移在单个事务内执行，失败则整体回滚。

### 3.4 生产准入门槛（硬性验收）

以下各项全部通过，才能把自研数据库用于生产：

1. **崩溃注入**：
   - 在提交的各个阶段 `kill -9` 进程；
   - 模拟部分写入（WAL 帧只写了一半）；
   - 模拟撕裂页（页只写了一部分）和校验和损坏；
   - 模拟 `fsync` 失败和磁盘写满。
   每次恢复后，已返回成功的事务必须完整存在，未提交的事务必须完全不存在。
2. **fuzz 与压力测试**：随机操作序列与 SQLite 对照执行，结果必须一致；并发读写压力下检查隔离性。
3. **完整性校验工具 `verify`**：检查每页和每帧的 CRC、主键与二级索引一致、唯一约束、外键、部分索引条件，输出明确的通过或失败。上线后定时运行。
4. **SQLite 双向无损迁移**：
   - `sqlite-import`：把现网 SQLite 文件导入自研数据库；
   - `sqlite-export`：把自研数据库导出为 SQLite 文件；
   - 导入后逐表比对行数，并对每张表按主键排序后的全量内容计算哈希，两边必须一致；
   - 上传文件目录 `FILES_DIR` 不入库，按文件逐个比对 `sha256`。
5. **一键回滚**：保留切换前的 SQLite 备份；回滚时用 `sqlite-export` 导出切换后新增的数据，恢复 Node v1.x 镜像，步骤见 §5.4。

## 4. 自研零依赖前端引擎

### 4.1 路线对比

现网前端没有 UI 库和路由库，运行时依赖只有 `react` 和 `react-dom`（另有自托管字体 `@fontsource-variable/syne`、`@fontsource-variable/sora`）。

| 路线 | 优点 | 缺点 |
|---|---|---|
| **A. 纯 TS 细粒度 Signals + 直接 DOM**（首选） | 无虚拟 DOM diff，只更新变化的节点；核心预计小于 3 KB gzip；零第三方运行时依赖 | 需要自己实现 keyed 列表、表单绑定和路由 |
| B. Rust 后端直出 HTML（SSR）+ 极薄原生交互 | 首屏几乎不加载 JS | 现有前端是多页 + hash 路由的交互应用，改为 SSR 需要重写页面结构和状态流，改动面大 |
| C. Rust→WASM 单页应用 | 与 Rust 后端同语言 | 表单和列表类应用频繁跨 JS-DOM 边界，开销大；包体约 100 KB 以上 |

结论：**选 A**。只有确实需要重计算的地方（例如上传前在前端压缩照片）才按需加载极小的 WASM 模块。B 作为备选，在 Phase 2 开始前用首屏时间实测再评估一次。

### 4.2 引擎能力

- `signal` / `computed` / `effect` / `batch`：细粒度依赖追踪，更新合并到一帧内执行。
- DOM 绑定：属性、文本、事件、class 的精确更新；组件卸载时自动清理 effect 和事件监听。
- keyed 列表协调：按 key 复用节点，支持插入、删除、移动。
- 轻量路由：保留现有 hash 路由（`#/records` 等）和 5 个 HTML 入口（`/`、`/login`、`/register`、`/redeem`、`/s/*`）。
- 体积目标：核心小于 3 KB gzip，全站 JS 小于 15 KB gzip（不含字体）。Phase 2 以构建产物实测为准。

### 4.3 与现网平滑衔接

- **视觉零回退**：完整复用 UKSEV 样式与 token（`client/src/styles.css`）和机械编辑风动效（纯 CSS + Web Animations API，含 `prefers-reduced-motion` 降级）。
- **PWA**：复用 `manifest.webmanifest`、`sw.js`（不缓存 `/api/*`）、图标和安装引导，包括 `PWA_CONFIG.appDownloadUrl` 钩子。
- **四语**：复用 v1.14 的词典（`zh-CN` / `zh-HK` / `en-GB` / `hi`）。
- **接口层**：复用现有 API 客户端的行为：CSRF 失败后重新拉取 `/api/me` 并重试一次、401 跳登录、错误只按 `code` 分支。
- **验收**：同一批页面在 Chromium 和 WebKit（桌面 + 手机视口）下截图对比，并跑现有前端测试改写后的用例。
- **安全约束不变**：CSP、`/s/*` 的 `no-referrer` 与 `noindex`、展示页包不含登录相关代码等现有构建断言继续保留。

## 5. Rust 后端单二进制迁移路径

### 5.1 必须逐项对齐的行为

| 领域 | 要求 |
|---|---|
| HTTP 路由与 JSON | 路径、方法、状态码、字段名和字段顺序无关的内容完全一致；错误体格式 `{"error":{"code","message","requestId"}}` 不变 |
| 错误码 | `shared/contract.ts` 中 `ERROR_STATUS` 的全部错误码及状态码不变；判断顺序仍是 401 → `csrf_invalid` → `mfa_required` → 资源与角色检查 |
| 会话 | Cookie `__Host-sid`，库中只存 SHA-256；v1.11 的个人超时 `effectiveLifetime`（空闲 = `h` 小时，绝对 = `min(720, max(h, 168))` 小时，`null` 用角色默认值）；半会话 10 分钟；会话升级为 `active` 时轮换 token |
| CSRF | `X-CSRF-Token` 为 HMAC-SHA256(`CSRF_HMAC_KEY`, 会话 id)；校验 `Origin` 等于 `APP_ORIGIN`；只接受 `application/json`，`POST /api/files` 例外 |
| 密码 | argon2id，参数与现网一致；已存的密码哈希必须能直接校验 |
| TOTP | 密钥用 `TOTP_ENC_KEY` 以 AES-256-GCM 加密存储，已存密文必须能解密 |
| Passkey | WebAuthn 注册与验证，`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN` 不变；已注册的通行密钥继续可用 |
| Turnstile | 服务端校验，使用 `TURNSTILE_SECRET` |
| 展示页 | `token_hash` 查找；`token_enc` 用 HKDF-SHA256（info `share-token-enc-v1`）从 `TOTP_ENC_KEY` 派生的密钥解密；照片接口 `GET /api/share/:token/photos/:photoId` 的鉴权与统一 404 |
| 文件 | `FILES_DIR`，按魔数判断类型，单文件 ≤ 5 MiB，文件权限 `0600`、目录 `0700`，下载权限仅本人和管理员 |
| 安全响应头 | 每个入口的 CSP 和其余响应头与 `server/security-headers.ts` 一致 |
| 代理 | `TRUSTED_PROXIES` 的解析规则不变 |
| CLI | `bootstrap-admin --email <e>`、`reset-mfa --email <e>`，输出和行为不变 |
| 审计 | 全部审计 action 及 `before`/`after`/`meta` 结构不变 |

### 5.2 环境变量

沿用现有名称，**不新增必填环境变量**：`NODE_ENV`（Rust 版可继续读取以保持部署配置不变）、`APP_ORIGIN`、`APP_NAME`、`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN`、`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET`、`CSRF_HMAC_KEY`、`TOTP_ENC_KEY`、`DATABASE_PATH`、`FILES_DIR`、`TRUSTED_PROXIES`、`STATIC_DIR`、`HOST`、`PORT`。

### 5.3 构建与镜像

- 前端构建产物在编译期嵌入单二进制；设置 `STATIC_DIR` 时改为从该目录读取，与现网一致。
- 多阶段构建：第一阶段编译 Rust 并构建前端，第二阶段使用最小运行镜像，以非 root 用户运行。
- 数据目录、备份与恢复流程沿用 `docs/DEPLOY.md` §5。

### 5.4 黑盒契约测试与切流

1. **契约一致性测试套件**：一组只通过 HTTP 调用的黑盒测试，覆盖全部接口、错误分支、权限、Cookie、响应头和审计结果。同一套测试分别对 Node v1.x 和 Rust v2.0 运行，逐字段比对响应（时间、id 等每次不同的字段按规则归一化后比较）。
2. **数据一致性**：用 §3.4 的迁移工具导入生产数据副本，两边对同一请求的结果必须一致。
3. **灰度**：先在独立环境用生产数据副本运行 Rust 版；通过后在维护窗口切换。
4. **回滚**：保留切换前的 SQLite 备份和 Node v1.x 镜像；回滚时停止 Rust 版，导出切换后新增的数据为 SQLite，启动 Node v1.x。回滚步骤在切换前演练一次。

## 6. v2.0 原生移动端

### 6.1 Android 原生 APK（兼容 HarmonyOS 4 及以前）

- **形态**：轻量原生壳，内嵌系统 WebView 加载线上站点，复用现有前端，不另写一套界面。
- **原生能力**：
  - 拍照和从相册选图，用于打卡照片凭证和报销收据，通过文件选择桥接交给网页；
  - Cookie 持久化，保持登录状态；
  - 外部链接在系统浏览器打开；展示页链接可从外部打开。
- **图标**：复用 `docs/wireframes/pwa/icons/` 中的 `icon.svg`、`icon-maskable.svg`、`favicon.svg`。这些 SVG 已拆成 `<g id="background">` 和 `<g id="foreground">` 两层，可直接用作 Android 自适应图标的背景层和前景层。
- **分发**：挂在 GitHub Release 上，提供直接下载链接。
- **签名**：签名 keystore 和口令只在 **PandaQuQ 本机终端**操作，绝不提交到仓库，也不发到聊天中。CI 如需签名，只通过受保护的密钥配置注入，不写入日志。

### 6.2 HarmonyOS NEXT（5+）ArkTS HAP

- 使用同源的双层矢量图标，按鸿蒙分层图标规范处理。
- 壳能力与 Android 版一致：Web 容器、文件与相机选择、Cookie 持久化。
- 签名方式与分发渠道在发布前确认（见 §8）。

### 6.3 分端两级安装引导

对接 #80 已预留的 `PWA_CONFIG.appDownloadUrl`（`client/src/app/pwaInstall.ts`，当前为 `null`）：

- **Android / 鸿蒙**：`appDownloadUrl` 有值时，先提示下载安装原生 App；用户点「暂不安装」后，降级为 Web「添加到桌面」提示。`appDownloadUrl` 为空时直接走 Web 安装提示。
- **iOS / Safari**：默认走两步「添加到主屏幕」引导。
- v2.0 发布原生包后，只需配置 `appDownloadUrl`，前端逻辑不用改。

## 7. 分阶段实施计划

| 阶段 | 内容 | 完成标准 |
|---|---|---|
| Phase 0 | PandaQuQ 拍板仓名、可见性和协议；建两个独立仓；编写黑盒契约一致性测试套件，先在 Node v1.x 上跑通 | 测试套件在 Node v1.x 上全部通过 |
| Phase 1 | 自研数据库：WAL、索引、事务、迁移、`verify`、`sqlite-import` / `sqlite-export` | §3.4 全部准入门槛通过 |
| Phase 2 | 自研前端引擎，逐页迁移现有界面 | 双引擎截图对比无视觉回退，体积达到目标 |
| Phase 3 | Rust 后端单二进制，接入自研数据库 | 契约一致性测试在 Rust 版上全部通过；回滚演练通过 |
| Phase 4 | Android APK、鸿蒙 HAP，配置 `appDownloadUrl`，发布 v2.0 Release | 安装引导分端回退实测通过；签名材料未入库 |

## 8. 待 PandaQuQ 拍板

1. 两个独立仓的名称（候选见 §2）。
2. 两个独立仓公开还是私有。
3. 开源协议（如果公开）。
4. HarmonyOS NEXT 的签名方式与分发渠道。
