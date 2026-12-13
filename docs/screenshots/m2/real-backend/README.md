# M2 screens against the real backend

Taken on 2026-12-13 (London time) with the production client build (`npm run build`) served by the real server from main
(backend M2 #29, contract v1.5), a temporary SQLite database and a temporary `FILES_DIR`. Light theme, 390x844 at 2x.

- Accounts (employees and admins) were inserted straight into the temporary database. Each admin enrolled TOTP on first login: the secret came from POST /api/auth/totp/enroll, the harness computed the code and confirmed it. Secrets stay in the harness folder, outside the repo. The production database was never used.
- Login went through Turnstile with Cloudflare's public test keys. Those keys always report the hostname `example.com`, so
  the test harness started the same app with Turnstile's expected hostname set to `example.com` while serving on
  `http://localhost` (Chromium keeps the `__Host-` session cookie only on a secure context). No other server change.
- Browser context: locale 'en-GB', timezoneId 'Europe/London', and Chromium launched with --lang=en-GB and
  LANG=en_GB.UTF-8. The locale alone was not enough: without LANG=en_GB.UTF-8 the native time inputs still showed
  AM/PM. 13a and 13e were re-shot this way on 2026-12-13 and now show 24-hour times.
- Shots are taken with no focused element and the pointer moved off the page, so there is no focus ring or hover state.
  Queue shots use the full page height when the page is taller than 844px.

| File | What it shows |
| --- | --- |
| 10a | not clocked in |
| 10b | clocked in, note field |
| 10d | clock-out under 1 minute: 「不到 1 分钟，没有记录。」, shift keeps running |
| 10c | clocked out, 「再打一段」 |
| 12a | my records |
| 13d | submitted record, 「申请修改」 |
| 13a | change-request sheet |
| 13b | pending request, 「撤回申请」 |
| 13f | withdrawn line |
| 13e | `409 entry_overlap` from the server, under 下班 |
| 15a-415 | server `415 unsupported_file_type` (a .png that is not an image) under 凭证 |
| 15a | new reimbursement with category and receipt |
| 17a-detail | detail with 类别 and 「已附凭证（PNG，20 KB）」 from `receipt` meta |
| 17a | pending change request with the 类别 before/after row (餐饮 → 交通) |
| 16b | list with 「已在审批中」 |
| 10e | admin clock page (打卡, admin note, nav 打卡 / 成员 / 审批) |
| 23a | review queue from the real server |
| 23a-self | admin A's own request: no buttons, only 「不能批自己的，要另一位管理员来批。」. The API answers approve and reject with 403 self_approval_forbidden. |
| 23a-after | queue after approving B's 12-08 request and rejecting B's 12-10 request |
| 23b | reject form filled in |
| 23b-empty | reject with an empty reason: 「请写驳回理由。」 |
| 23c | 409 target_changed: calm notice, 刷新 and 驳回, 批准 disabled |
| 23d | 409 entry_overlap: 「没批准：和 02:00–02:45 那条记录重叠。」, request stays pending, 批准 still clickable |
| 24a | member D's hours, total from /api/admin/totals |
| 24a-usergone | totals 422 {field:'userIds'} for an unknown member id: 「有的员工已经不在了，刷新后重新选。」 with 刷新 above the list |
| 25a | edit form before saving (下班 17:00 → 17:10), no bottom nav |
| 25a-saved | after saving: 「已保存，记进了修改记录。」 and the new log row |
| 25a-history | change log with action names and derived fields: 管理员修改, 下班 —→16:02, 时长 —→1m, 状态 进行中→已结束; 上班打卡 below |
| 25b | admin edit overlap under 下班 with 查看那条记录, no bottom nav |
