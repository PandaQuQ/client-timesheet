//! Contract error codes, HTTP statuses, and exact Chinese messages from `server/http/errors.ts`.

use std::collections::BTreeMap;

use crate::json::JsonValue;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub code: &'static str,
    pub status: u16,
    pub message: String,
    pub details: Option<BTreeMap<String, JsonValue>>,
    pub headers: Vec<(String, String)>,
}

impl ApiError {
    pub fn new(code: &'static str) -> Self {
        let (status, msg) = code_meta(code);
        Self {
            code,
            status,
            message: msg.to_string(),
            details: None,
            headers: Vec::new(),
        }
    }

    pub fn validation(field: &str) -> Self {
        let mut details = BTreeMap::new();
        details.insert("field".to_string(), JsonValue::String(field.to_string()));
        let mut e = Self::new("validation_failed");
        e.details = Some(details);
        e
    }

    pub fn record_settled(target_kind: &str, target_id: &str, settlement_id: &str) -> Self {
        let mut details = BTreeMap::new();
        details.insert(
            "targetKind".to_string(),
            JsonValue::String(target_kind.to_string()),
        );
        details.insert(
            "targetId".to_string(),
            JsonValue::String(target_id.to_string()),
        );
        details.insert(
            "settlementId".to_string(),
            JsonValue::String(settlement_id.to_string()),
        );
        let mut e = Self::new("record_settled");
        e.details = Some(details);
        e
    }

    pub fn to_json(&self, request_id: &str) -> JsonValue {
        let mut inner = BTreeMap::new();
        inner.insert("code".into(), JsonValue::String(self.code.to_string()));
        inner.insert("message".into(), JsonValue::String(self.message.clone()));
        inner.insert(
            "requestId".into(),
            JsonValue::String(request_id.to_string()),
        );
        if let Some(d) = &self.details {
            inner.insert("details".into(), JsonValue::Object(d.clone()));
        }
        let mut outer = BTreeMap::new();
        outer.insert("error".into(), JsonValue::Object(inner));
        JsonValue::Object(outer)
    }
}

fn code_meta(code: &str) -> (u16, &'static str) {
    match code {
        "invalid_code" => (400, "码无效或已失效"),
        "turnstile_failed" => (400, "人机验证没有通过，请重试"),
        "unauthenticated" => (401, "请先登录"),
        "invalid_credentials" => (401, "邮箱或密码不对"),
        "invalid_mfa_code" => (401, "验证码不对"),
        "csrf_invalid" => (403, "请求校验失败，请刷新后重试"),
        "mfa_required" => (403, "需要先完成两步验证"),
        "forbidden" => (403, "无权执行该操作"),
        "not_found" => (404, "找不到"),
        "last_admin" => (409, "至少要保留一个启用的管理员"),
        "mfa_last_method" => (409, "管理员至少要保留一种两步验证方式"),
        "code_not_active" => (409, "这个码已经不能撤销"),
        "email_taken" => (409, "这个邮箱已经注册过了"),
        "display_name_taken" => (409, "这个名字已经有人用了，换一个吧"),
        "weak_password" => (
            422,
            "密码太弱：12–128 个字符，不能是常见密码，也不能和邮箱相同",
        ),
        "validation_failed" => (422, "输入不合法"),
        "too_many_attempts" => (429, "尝试太频繁，请稍后再试"),
        "range_invalid" => (422, "日期区间不对"),
        "idempotency_key_required" => (400, "请求缺少有效的 Idempotency-Key"),
        "idempotency_key_reuse" => (422, "这个 Idempotency-Key 已经用于另一个请求"),
        "self_approval_forbidden" => (403, "不能批准自己的申请"),
        "already_clocked_in" => (409, "已经在上班中了"),
        "not_clocked_in" => (409, "现在没有进行中的打卡"),
        "entry_too_short" => (422, "不到 1 分钟，没有记录"),
        "entry_overlap" => (409, "和另一条记录的时间重叠"),
        "change_request_pending" => (409, "这条记录已经有一个待处理的修改申请"),
        "change_request_not_pending" => (409, "这个申请已经处理过了"),
        "target_changed" => (409, "记录在申请提交后已经变了"),
        "version_conflict" => (409, "记录已经被改过，请刷新后再试"),
        "void_window_expired" => (409, "已超过 15 分钟，不能直接撤销"),
        "file_too_large" => (413, "文件超过 50 MiB"),
        "unsupported_file_type" => (
            415,
            "只支持 JPEG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 和 PDF",
        ),
        "project_not_assigned" => (403, "你没有被派遣到该项目"),
        "project_archived" => (409, "该项目已归档，无法打卡"),
        "project_name_taken" => (409, "项目名已被使用，换一个吧"),
        "cannot_delete_self" => (409, "不能删除自己的账号"),
        "user_deleted" => (409, "这个账号已删除"),
        "code_not_deletable" => (409, "可用的码要先撤销，已用的码不能删除"),
        "position_name_taken" => (409, "职位名已被使用，换一个吧"),
        "position_archived" => (409, "该职位已归档，无法分配"),
        "position_reimbursement_not_allowed" => (403, "当前职位不支持充电或加油报销"),
        "direct_edit_not_allowed" => (409, "非当日记录不能直接修改，请提交修改申请"),
        "record_settled" => (409, "该记录已结算锁定，请先撤销对应结算再修改"),
        "settlement_empty" => (409, "当前筛选与勾选下没有可结算的未结记录"),
        "settlement_already_undone" => (409, "该结算记录已撤销"),
        "entry_still_open" => (409, "这条记录还在进行中，请先结束打卡再分割"),
        "split_not_needed" => (409, "这条记录未跨班次边界，无需分割"),
        "pay_rate_request_pending" => (409, "该项目已有待审核的费率申请，请等待管理员处理"),
        "pay_rate_request_already_decided" => (409, "该费率申请已处理"),
        _ => (500, "服务器出错了，请稍后再试"),
    }
}
