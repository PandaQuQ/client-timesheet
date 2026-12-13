# M2 employee screens against the real backend

Taken on 2026-12-13 (London time) with the production client build (`npm run build`) served by the real server from main
(backend M2 #29, contract v1.5), a temporary SQLite database and a temporary `FILES_DIR`. Light theme, 390x844 at 2x.

- One employee account was inserted straight into the temporary database (no admin, so 10e is not covered here).
- Login went through Turnstile with Cloudflare's public test keys. Those keys always report the hostname `example.com`, so
  the test harness started the same app with Turnstile's expected hostname set to `example.com` while serving on
  `http://localhost` (Chromium keeps the `__Host-` session cookie only on a secure context). No other server change.
- The native time inputs show a 12-hour clock because the browser ran with its default locale; the app sends and shows
  24-hour times everywhere else.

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
