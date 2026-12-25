# 部署说明

适用：`PandaQuQ/client-timesheet`，以 main 上的代码为准。本文只写环境变量名和用途，不写任何值、主机名或地址。示例统一用 `https://app.example.com` 这类占位。部署需要 Panda 批准，Cloudflare 侧的配置由 Panda 手动完成。

## 1. 运行环境

- **Node 24.24.0**，两处同时锁定：`.nvmrc`（`24.24.0`）和 `Dockerfile`（`node:24.24.0-bookworm-slim`）。CI 通过 `node-version-file: .nvmrc` 读取版本。升级 Node 时两处一起改。
- SQLite 使用 Node 内置的 `node:sqlite`，数据库本身不需要原生编译（密码哈希用的 `@node-rs/argon2` 使用预编译二进制）。Node 24 文档标注 `node:sqlite` 自 24.15.0 起为候选发布状态（Stability 1.2）。若启动日志中出现 `ExperimentalWarning: SQLite is an experimental feature`，可忽略。
- 镜像分两阶段构建：先构建前端到 `dist/client`，运行阶段只装生产依赖，以 `node` 用户运行，入口是 `npm start`（即 `NODE_ENV=production tsx server/index.ts`）。
- 容器内 `HOST=0.0.0.0`、`PORT=8787`。应用本身不对外暴露端口，只经 Cloudflare Tunnel 访问。

## 2. 数据目录

- 镜像创建 `/app/data`，属主为 `node` 用户，并把 `DATABASE_PATH` 设为 `/app/data/timesheet.db`。
- **必须把持久卷挂载到 `/app/data`**。不挂卷时数据库写在容器可写层，容器重建或重新部署后数据全部丢失。
- 数据库以 WAL 模式运行，同一目录下会出现 `-wal` 和 `-shm` 文件，都属于数据库的一部分，备份和恢复时要一起考虑（见 §5）。
- 启动时自动建目录并执行迁移，不需要手动建表。
- **收据文件**（M2）存放在 `FILES_DIR` 目录下，默认是数据库文件旁边的 `files` 目录，即在数据卷 `/app/data` 内，镜像里是 `/app/data/files`。目录不存在时，第一次保存收据会自动创建，权限 `0700`；收据文件权限 `0600`，文件名是服务端生成的 id，不使用客户端提供的文件名。`FILES_DIR` 必须在持久卷上，否则容器重建后收据会丢失。收据不能被当作静态文件下载，所以服务启动时会自动检查 `FILES_DIR` 是否等于 `STATIC_DIR` 或在它下面。两个路径都先解析为绝对路径，再用 realpath 解析；路径尚不存在时，从最近一个已存在的上级目录解析，再接上余下的部分。命中时服务在标准错误输出 `config error: FILES_DIR must not be inside STATIC_DIR: ...`，写明两个解析后的路径，以退出码 1 退出，并且不会创建该目录。没设 `STATIC_DIR` 时，检查和应用实际提供静态文件的目录一致，即默认的 `dist/client`（相对于应用根目录）。`STATIC_DIR` 设为空字符串时不会改用默认值，而是解析为工作目录（镜像里是 `/app`），默认的 `/app/data/files` 在它下面，因此服务拒绝启动；这属于错误配置。
- 命令行工具 `npm run cli -- bootstrap-admin --email <邮箱>` 和 `npm run cli -- reset-mfa --email <邮箱>` 也读 `DATABASE_PATH`，在容器内执行时要保证指向同一个数据库文件。第一个管理员由 `bootstrap-admin` 生成管理员注册码创建：只在没有已启用的管理员时可用，注册码只打印一次，24 小时内有效，到 `/redeem` 兑换。

- **上传出错时关闭连接**（#34）：`POST /api/files` 的上传被提前中止时，例如文件超过 5 MiB（5,242,880 字节）返回 `413 file_too_large`，或 multipart 格式不对、缺少或多出 part 返回 `422 validation_failed {field:'file'}`，响应带 `Connection: close`。服务不再读取剩余的请求体，完整发出 JSON 错误后先半关闭连接（发送 FIN），约 2 秒后销毁连接。成功的上传（`201`）不受影响。建议前面的反向代理（如 Cloudflare）原样转发这个响应，不要因为连接被关闭而重试上传请求。如果代理自己的请求体大小上限低于 5 MiB，会先由代理拒绝。

## 3. 环境变量

生产模式指 `NODE_ENV=production`（镜像和 `npm start` 都会设置）。生产模式下缺少必需项，或来源不是 https，服务拒绝启动并打印 `config error: ...`。非生产模式下缺少的密钥会用临时随机值代替并给出警告。

| 变量 | 用途 | 生产环境必需 | 默认值 |
|---|---|---|---|
| `NODE_ENV` | 为 `production` 时启用生产校验 | 是（镜像已设置） | 无 |
| `APP_ORIGIN` | 所有写请求的 `Origin` 必须与之完全相同；末尾斜杠会被去掉 | 是，且必须是 `https://` 开头 | 非生产：`http://localhost:5173` |
| `APP_NAME` | 应用名，经 `GET /api/config` 下发给前端 | 否 | `工时账本` |
| `CSRF_HMAC_KEY` | 计算 CSRF token 的 HMAC 密钥，至少 32 字节 | 是 | 非生产：临时随机值 |
| `TOTP_ENC_KEY` | 用 AES-256-GCM 加密存储 TOTP 密钥，必须正好 32 字节，写成 64 个十六进制字符或 base64 | 是 | 非生产：临时随机值 |
| `TURNSTILE_SECRET` | 服务端调用 Turnstile siteverify 的密钥，只在服务端使用，不写日志 | 是 | 无；缺失时校验一律失败 |
| `TURNSTILE_SITE_KEY` | Turnstile 公开站点密钥，运行时经 `GET /api/config` 下发，不在构建时写入，所以同一个镜像可用于所有部署 | 是 | 空 |
| `WEBAUTHN_RP_ID` | 通行密钥的 RP ID，必须与最终使用的主机名一致 | 是 | 非生产：`WEBAUTHN_ORIGIN` 的主机名 |
| `WEBAUTHN_ORIGIN` | 通行密钥校验的来源 | 否，但设置后生产环境必须是 `https://` 开头 | `APP_ORIGIN` |
| `ANDROID_APK_PACKAGE` | Android APK 包名（如 `com.example.timesheet`），须含至少一个 `.`，用于 `/.well-known/assetlinks.json` | 否 | 空 |
| `ANDROID_APK_SHA256` | Android APK 签名证书的 SHA-256 公钥指纹，支持逗号分隔多个（冒号十六进制或 64 位十六进制，自动规范化为大写 `XX:XX:...` 并去重）；用于 `/.well-known/assetlinks.json` 与 WebAuthn origin 白名单 | 否 | 空 |
| `DATABASE_PATH` | SQLite 文件路径 | 否 | 镜像：`/app/data/timesheet.db`；其他情况：`data/timesheet.db` |
| `TRUSTED_PROXIES` | 允许设置 `CF-Connecting-IP` 的连接来源地址，即 cloudflared 的地址，逗号分隔，每项可以是精确 IP 或 CIDR 网段（IPv4 或 IPv6）。只有连接的来源地址在列表内时才采用该请求头，否则按来源地址计，防止伪造来源 IP | 否 | `127.0.0.1,::1` |
| `APP_DOWNLOAD_URL` | Android APK 下载链接（经 `GET /api/config` 下发），生产环境需为 `https://`，未配置则前端隐藏下载入口 | 否 | 空 |
| `UBUNTU_DOWNLOAD_URL` | Ubuntu Touch `.click` 下载链接（经 `GET /api/config` 下发），生产环境需为 `https://` | 否 | 空 |
| `HARMONY_DOWNLOAD_URL` | HarmonyOS NEXT `.hap` 下载链接（经 `GET /api/config` 下发），生产环境需为 `https://` | 否 | 空 |
| `HOST` | 监听地址 | 否 | 镜像：`0.0.0.0`；其他情况：`127.0.0.1` |
| `PORT` | 监听端口 | 否 | `8787` |
| `STATIC_DIR` | 前端构建产物目录 | 否 | `dist/client` |
| `FILES_DIR` | 收据文件目录，须在持久卷上，且不能在 `STATIC_DIR` 下面 | 否 | 数据库文件旁边的 `files` 目录；镜像：`/app/data/files` |

说明：

- 自 #15 起，服务端校验 Turnstile siteverify 返回的 `hostname` 等于 `APP_ORIGIN` 的主机名（忽略大小写，不含端口），不一致时返回 `400 turnstile_failed`。因此 Cloudflare 中该 Turnstile 组件允许的主机名必须包含 `APP_ORIGIN` 的主机名，否则登录、注册、兑换都会失败。
- `TRUSTED_PROXIES` 自 #18 起支持 CIDR 网段，IPv4 和 IPv6 都可以，例如 `172.16.0.0/12`（文档示例）。有非法条目时，服务启动失败并抛出 `ConfigError`，错误信息里写明是哪个条目。
- IPv4 来源只与 IPv4 条目匹配，IPv6 来源只与 IPv6 条目匹配。IPv4 映射的来源地址（`::ffff:a.b.c.d`）仍先转成 IPv4 再按 IPv4 匹配，所以 Docker 网桥应写 IPv4 网段，例如 `172.16.0.0/12`。
- 自 #21 起，以下条目在启动时被拒绝，服务抛出 `ConfigError` 并在错误信息里写明条目：
  1. 以 `::ffff:` 开头的条目，精确 IP 或网段都算，大小写不限；
  2. 任何 `/0` 网段，包括 `0.0.0.0/0` 和 `::/0`；
  3. 与 IPv4 映射段 `::ffff:0:0/96` 有重叠的 IPv6 网段，例如 `::/8`、`::/64`、`::/80`，以及起点落在映射段内的网段，例如 `::ffff:8000:0/97`。
- cloudflared 运行在容器里时，它的容器 IP 重启后可能变化，应填写覆盖其所在 Docker 网络的网段。网段要尽量窄：网段内的任何来源都能伪造客户端 IP，从而绕过按 IP 的限频。
- cloudflared 连接应用时的来源地址不在列表内时，按 IP 的限频会把所有访客算成同一个地址。
- 更换域名会使已注册的通行密钥失效，`WEBAUTHN_RP_ID` 和 `WEBAUTHN_ORIGIN` 要在上线前定好。
- 仓库内不写死任何生产域名：服务端与 Web 前端统一从部署时环境变量（`APP_ORIGIN`、`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN`、`APP_DOWNLOAD_URL`、`UBUNTU_DOWNLOAD_URL`、`HARMONY_DOWNLOAD_URL`）及当前访问 `Origin` 获取；移动端壳通过构建参数 `-PAPP_ORIGIN=https://app.example.com`（或 Actions repository variable `APP_ORIGIN`）注入。
- **`TOTP_ENC_KEY` 丢失或更换后，已存储的 TOTP 密钥无法解密**，已绑定验证器的用户将无法通过 TOTP 验证。该密钥要和数据库备份分开妥善保存；确需更换时，受影响用户需要由管理员重置两步验证。
- 更换 `CSRF_HMAC_KEY` 会使已发出的 CSRF token 失效，前端重新获取即可，不影响数据。

### 3.1 生成随机密钥

在可信机器上生成，只写入服务器的环境配置，不进仓库、群聊或日志：

```sh
openssl rand -hex 32      # 64 个十六进制字符，适合 TOTP_ENC_KEY
openssl rand -base64 48   # 适合 CSRF_HMAC_KEY（至少 32 字节）
```

Turnstile 的两个密钥和通行密钥相关配置来自 Panda 的 Cloudflare 设置和最终域名，不由上面的命令生成。

### 3.2 Android APK 原生通行密钥（Digital Asset Links）

Android 客户端壳基于系统 `WebView` + `androidx.webkit`（`WEB_AUTHENTICATION_SUPPORT_FOR_APP`）调用系统 Credential Manager 完成通行密钥注册与验证。自托管实例如需开启 Android APK 原生通行密钥，服务端须同时配置 `ANDROID_APK_PACKAGE` 与 `ANDROID_APK_SHA256`：

1. **提取签名证书公钥指纹**（只使用公钥 SHA-256 指纹，切勿泄露 keystore 或私钥）：
   ```sh
   apksigner verify --print-certs <app-release.apk>
   # 或
   keytool -list -v -keystore <release.jks> -alias <alias>
   ```
   取证书的 `SHA-256` 指纹写入 `ANDROID_APK_SHA256`；如需同时兼容多把签名证书（例如开发签与发布签），用英文逗号分隔。格式非法时服务端在启动阶段报错退出。
2. **Digital Asset Links 端点（`GET /.well-known/assetlinks.json`）**：
   - 匿名可访问，仅允许 `GET` 和 `HEAD`（其他方法返回 `405 Method Not Allowed` 与 `Allow: GET, HEAD`），响应带 `Cache-Control: public, max-age=300`。
   - `ANDROID_APK_PACKAGE` 与 `ANDROID_APK_SHA256` 均已配置时，返回标准 JSON 数组，声明 `delegate_permission/common.handle_all_urls` 与 `delegate_permission/common.get_login_creds`，目标为 `namespace: "android_app"`、`package_name` 与规范化后的 `sha256_cert_fingerprints`：
     ```json
     [
       {
         "relation": [
           "delegate_permission/common.handle_all_urls",
           "delegate_permission/common.get_login_creds"
         ],
         "target": {
           "namespace": "android_app",
           "package_name": "com.example.timesheet",
           "sha256_cert_fingerprints": [
             "AA:BB:CC:..."
           ]
         }
       }
     ]
     ```
   - 任一变量未配置时返回 `200 []`，不影响 Web 端通行密钥或 TOTP/恢复码登录。
   - 前置反向代理或 Cloudflare 规则必须放行 `/.well-known/assetlinks.json` 匿名访问，且不要改写路径或返回登录页。
3. **WebAuthn Origin 校验**：
   - 服务端将 `ANDROID_APK_SHA256` 中的每个 32 字节指纹按无填充 Base64URL 编码，派生为 `android:apk-key-hash:<base64url_nopad>`，与 `APP_ORIGIN` 一起作为 `clientDataJSON.origin` 白名单，覆盖注册验证（`POST /api/auth/webauthn/register/verify`）、登录验证（`POST /api/auth/webauthn/authenticate/verify`）以及敏感操作二次验证（如重新生成恢复码）。
4. **上线自检**：
   ```sh
   curl -fsS https://app.example.com/.well-known/assetlinks.json
   ```
   确认返回 HTTP `200`、`Content-Type: application/json`，且包含目标 `package_name` 与 `sha256_cert_fingerprints`。

## 4. 构建与启动

```sh
docker build -t client-timesheet .
docker run -d --name client-timesheet \
  --env-file <服务器上的环境文件> \
  -v <数据卷>:/app/data \
  client-timesheet
```

环境文件只放在服务器上，权限收紧，不提交到仓库（`.env` 已被忽略）。启动后查看日志，确认没有 `config error`，并出现监听提示。

## 5. 备份与恢复

契约要求每日备份一次，备份放在数据目录之外，保留 14 天的日备份加 8 周的周备份，备份加密，每月做一次恢复演练。备份里有密码哈希和加密后的 TOTP 密钥，按敏感数据对待；备份目的地由 Panda 定。

### 5.1 备份

数据库是 WAL 模式，直接复制 `.db` 文件可能漏掉尚未合并的内容。用 `VACUUM INTO` 做在线备份，服务运行时也可以执行，得到的是一个一致的单文件。

**收据文件要和数据库一起备份。** `VACUUM INTO` 只备份数据库，不包含 `FILES_DIR` 里的收据文件；数据库里的 `files` 表只记录收据的元数据和存储位置。只恢复数据库时，收据记录会指向不存在的文件。每次备份都要在同一次备份中，把数据库备份和当时的收据目录一起复制出来：

```sh
docker cp client-timesheet:/app/data/files <备份目录>/receipts-<日期>   # FILES_DIR 为默认值时
```

`FILES_DIR` 另行设置时，把源路径换成实际的收据目录。数据库备份和复制收据目录之间仍可能有新的上传，两者要尽量挨着做；也可以在停止服务后备份，得到完全一致的一份。两份一起加密后放到备份目的地。

数据库备份命令如下。镜像里有 Node，可以直接在容器内执行：

```sh
docker exec -i client-timesheet node --input-type=module - /tmp/timesheet-backup.db <<'EOF'
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
const out = process.argv[2];
if (existsSync(out)) { console.error("output exists: " + out); process.exit(1); }
const db = new DatabaseSync(process.env.DATABASE_PATH, { readOnly: true });
db.prepare("VACUUM INTO ?").run(out);
db.close();
console.log("backup written: " + out);
EOF
docker cp client-timesheet:/tmp/timesheet-backup.db <备份目录>/timesheet-<日期>.db
docker exec client-timesheet rm -f /tmp/timesheet-backup.db
```

容器内的 `/tmp` 不持久，复制备份后即可删除。备份文件随后加密（契约指定 age），再移到备份目的地。

校验备份：

```sh
node --input-type=module - <备份文件> <<'EOF'
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const r = db.prepare("PRAGMA integrity_check").get();
console.log(r);
process.exit(Object.values(r)[0] === "ok" ? 0 : 1);
EOF
```

输出 `integrity_check` 为 `ok` 即通过。

### 5.2 恢复

1. 停止应用容器，避免恢复过程中有写入。
2. 保留当前数据库文件及其 `-wal`、`-shm` 文件，另存一份，便于回退。
3. 收据目录也要一起恢复：保留当前的 `FILES_DIR` 目录另存一份，再把同一时间点的收据备份复制回 `FILES_DIR`，确认属主是 `node` 用户，文件权限为 `0600`。数据库和收据必须来自同一次备份。
4. 删除 `/app/data` 中旧的 `timesheet.db`、`timesheet.db-wal`、`timesheet.db-shm`，把解密后的备份放到 `DATABASE_PATH` 指向的位置，并确认属主是 `node` 用户。旧的 `-wal` 文件不删会与恢复的数据库不一致。
5. 启动容器。启动时会自动执行迁移。
6. 用管理员账号登录并抽查数据。备份之后绑定的 TOTP 依赖备份时的 `TOTP_ENC_KEY`，恢复时必须使用同一把密钥。

### 5.3 建议计划

- 每日一次在线备份，保留 14 天。
- 每周保留一份，保留 8 周。
- 每月在非生产环境做一次恢复演练，确认备份可用。

## 6. 部署检查清单

- [ ] 持久卷已挂载到 `/app/data`，属主为 `node` 用户。
- [ ] 生产环境必需的变量都已设置，`APP_ORIGIN`（以及设置了的 `WEBAUTHN_ORIGIN`）是 https。
- [ ] `TRUSTED_PROXIES` 包含 cloudflared 连接应用时的来源地址，可以是精确 IP 或 CIDR 网段（IPv4/IPv6）；cloudflared 在容器里时填写覆盖其 Docker 网络的窄 IPv4 网段；没有 `::ffff:` 开头、`/0` 或与 `::ffff:0:0/96` 重叠的条目（这些条目启动时被拒绝）。
- [ ] `TOTP_ENC_KEY` 已单独妥善保存。
- [ ] 应用前面是 Cloudflare Tunnel，应用端口不直接对外。
- [ ] 不启用 Cloudflare Access；安全由应用自己负责。
- [ ] 展示页默认使用独立子域名，由 Panda 在 Cloudflare 配置；应用按路径 `/s/*` 识别展示页。
- [ ] Cloudflare 限速规则为建议项，由 Panda 配置；应用自带限频，不依赖外层。
- [ ] 已配置每日备份，并做过一次恢复验证。
- [ ] 备份同时包含数据库和 `FILES_DIR` 里的收据文件。
- [ ] `FILES_DIR` 在持久卷上；收据文件权限为 `0600`。
- [ ] 启动时没有出现 `config error: FILES_DIR must not be inside STATIC_DIR`；如果出现，把 `FILES_DIR` 移到 `STATIC_DIR` 之外。
- [ ] 用 `bootstrap-admin` 创建第一个管理员。
- [ ] （如需 Android APK 原生通行密钥）已配置 `ANDROID_APK_PACKAGE` 与 `ANDROID_APK_SHA256`，且 `https://app.example.com/.well-known/assetlinks.json` 匿名返回包含目标包名与证书 SHA-256 指纹的 JSON 数组。
