# M3 线框：成员管理、注册码、账本设置

M3 的 27 屏线框。文案逐字来自 `docs/SPEC.md` §12.3（含 #43 补的 v1.7 行），接口以 `docs/contract.md` v1.7 为准。PM 2026-12-13 定：设计稿进仓库，不再只放在电脑上。

视觉直接用已上线的 M2 client：`html/client.css` 是 `client/src/styles.css` 和 `client/src/app.css` 的原样拷贝，`m3.css` 只加 M3 新需要的布局规则，颜色和字体全部走 client 的 token。

## 屏

| 屏 | 内容 |
|---|---|
| `m3-20a` | 成员列表 |
| `m3-20d` | 成员管理 |
| `m3-20d-self` | 自己的账号 |
| `m3-20d-last-admin` | 最后一个管理员 |
| `m3-20d-disabled` | 已停用的成员 |
| `m3-20d-name-taken` | 显示名重名 |
| `m3-20b-last-admin-409` | 409 last_admin 兜底 |
| `m3-20e-disable` | 停用确认（有进行中的打卡）（弹层） |
| `m3-20e-disable-self` | 停用自己（弹层） |
| `m3-20e-signout` | 强制下线确认（弹层） |
| `m3-20e-mfa-reset` | 重置两步验证确认（弹层） |
| `m3-20e-role-promote` | 设为管理员确认（弹层） |
| `m3-20c-reset-new` | 生成重置码（弹层） |
| `m3-20c-reset-shown` | 重置码已生成（弹层） |
| `m3-21a` | 生成注册码（弹层） |
| `m3-21c` | 生成注册码：姓名重名（弹层） |
| `m3-21b` | 注册码已生成（弹层） |
| `m3-22a` | 注册码列表 |
| `m3-22b` | 重置码列表 |
| `m3-24b` | 已停用成员的工时（进行中的打卡） |
| `m3-29a` | 账本设置 |
| `m3-29b` | 选了新时区 |
| `m3-29c` | 确认改账本时区（弹层） |
| `m3-29d` | 时区无效（422） |
| `m3-29e` | 已保存 |
| `m3-29f` | 选账本时区（弹层） |
| `m3-29g` | 按城市名搜索（弹层） |

## 目录

- `html/`：每屏一个 HTML，`index.html` 是目录。浏览器直接打开就能看。
- `png/{light,dark}-{mobile,desktop}/`：手机 390px（2 倍图），桌面 1280px。
- `sheets/m3-light.png`、`sheets/m3-dark.png`：手机版总览。
- `generate.mjs`：生成 `html/` 和 `screens.json`。
- `render.py`：截图、压缩、拼总览。

## 重新生成

在仓库根目录：

```sh
node docs/wireframes/m3/generate.mjs
uv run --with playwright --with pillow python docs/wireframes/m3/render.py
```

新机器第一次跑先装浏览器：`uv run --with playwright python -m playwright install chromium`。

截图时去掉了焦点框、悬停和过渡。PNG 压成 256 色。

## 约定

- 虚线金边的「示例数据」小标签是线框注释，不是界面文案。29b「换一下会怎样」里的灰底「示例数据」标签是界面文案（SPEC 要求）。
- 确认弹层：停用、强制下线、重置两步验证用危险色；设为管理员、降为员工、确认修改用主色。页面上触发这些弹层的按钮，危险的用危险色描边，其余用普通描边按钮。恢复不弹确认。
- 底部导航三项不变（打卡、成员、审批）。账本设置（29a–29g）算表单页，手机上不显示底部导航；弹层打开时也不显示。
- 注册码和账本设置的入口在成员页底部（20a）。
- 时区选项：城市和偏移是两个分开的元素，中间不加分隔符；下面一行灰色小字是 IANA 名，用现行拼法显示（`Europe/Kyiv`、`Asia/Kolkata`），存的值不变。
- 自己的账号页（20d-self、20d-last-admin、20b）不显示「生成重置码」（B8：界面不放入口）。

- UI ruling 2026-12-13：20d-disabled 不显示「强制下线」这一行，已停用的成员没有会话。
- UI ruling 2026-12-13: 两步验证 everywhere; SPEC to follow. Screens say 「两步验证」 even where SPEC §12.3 still says 「二步验证」.

## 线框里 SPEC 没写死、由 UI 补的地方

- 21b 的标题沿用 21a 的「添加成员：生成注册码」，「只显示这一次」放在提示条里，跟 20c 一致。
- 24b 进行中那一行写「09:00 至 还没下班」。
- 29b 例子的说明句「一段班次：伦敦时间 12-09 18:00 至次日 02:00，8h。」和「按伦敦分天」「按上海分天」两个小标签。
- 29e「最近的修改」那一行上面的时间和操作人。
- 登录和安全里三行的小标题「两步验证」「强制下线」「重置码」。
