//! Registers all `client-timesheet` v1.15 tables, constraints, and B-Tree indexes on `LedgerStore`.

use ledger_store::{LedgerStore, Predicate, Result, TableSchema, Value};

pub fn register_all_tables(store: &mut LedgerStore) -> Result<()> {
    // 1. users (partial unique on live email so soft-deleted emails can be reused)
    store.register_table(
        TableSchema::new("users", vec!["id".into()])
            .with_unique_index(
                "users_email_live",
                vec!["email".into()],
                Some(Predicate::Ne(
                    "status".into(),
                    Value::Text("deleted".into()),
                )),
            )
            .with_check(
                "users_role_chk",
                Predicate::In(
                    "role".into(),
                    vec![Value::Text("admin".into()), Value::Text("employee".into())],
                ),
            )
            .with_check(
                "users_status_chk",
                Predicate::In(
                    "status".into(),
                    vec![
                        Value::Text("active".into()),
                        Value::Text("disabled".into()),
                        Value::Text("deleted".into()),
                    ],
                ),
            ),
    )?;

    // 2. sessions
    store.register_table(
        TableSchema::new("sessions", vec!["id_hash".into()])
            .with_secondary_index("sessions_user_idx", vec!["user_id".into()], None)
            .with_foreign_key(
                "fk_sessions_user",
                vec!["user_id".into()],
                "users",
                vec!["id".into()],
                true,
            ),
    )?;

    // 3. registration_codes (bootstrap / invite / password_reset)
    store.register_table(
        TableSchema::new("registration_codes", vec!["id".into()]).with_unique_index(
            "codes_hash_uniq",
            vec!["code_hash".into()],
            None,
        ),
    )?;

    // 4. user_totp
    store.register_table(
        TableSchema::new("user_totp", vec!["user_id".into()]).with_foreign_key(
            "fk_totp_user",
            vec!["user_id".into()],
            "users",
            vec!["id".into()],
            true,
        ),
    )?;

    // 5. recovery_codes
    store.register_table(
        TableSchema::new("recovery_codes", vec!["id".into()])
            .with_secondary_index("recovery_user_idx", vec!["user_id".into()], None)
            .with_foreign_key(
                "fk_recovery_user",
                vec!["user_id".into()],
                "users",
                vec!["id".into()],
                true,
            ),
    )?;

    // 6. projects
    store.register_table(
        TableSchema::new("projects", vec!["id".into()]).with_unique_index(
            "projects_name_live",
            vec!["name".into()],
            Some(Predicate::IsNull("archived_at".into())),
        ),
    )?;

    // 7. project_members
    store.register_table(
        TableSchema::new(
            "project_members",
            vec!["project_id".into(), "user_id".into()],
        )
        .with_secondary_index("pm_user_idx", vec!["user_id".into()], None),
    )?;

    // 8. time_entries (partial unique: at most one live open entry per user)
    store.register_table(
        TableSchema::new("time_entries", vec!["id".into()])
            .with_unique_index(
                "time_entries_one_open",
                vec!["user_id".into()],
                Some(Predicate::And(vec![
                    Predicate::IsNull("ended_at".into()),
                    Predicate::IsNull("deleted_at".into()),
                ])),
            )
            .with_secondary_index(
                "time_entries_user_start",
                vec!["user_id".into(), "started_at".into()],
                None,
            ),
    )?;

    // 9. time_entry_photos
    store.register_table(
        TableSchema::new("time_entry_photos", vec!["id".into()]).with_secondary_index(
            "photos_entry_idx",
            vec!["time_entry_id".into()],
            None,
        ),
    )?;

    // 10. change_requests
    store.register_table(
        TableSchema::new("change_requests", vec!["id".into()]).with_secondary_index(
            "cr_entry_idx",
            vec!["time_entry_id".into()],
            None,
        ),
    )?;

    // 11. reimbursements
    store.register_table(
        TableSchema::new("reimbursements", vec!["id".into()]).with_secondary_index(
            "reimb_user_idx",
            vec!["user_id".into()],
            None,
        ),
    )?;

    // 12. share_pages
    store.register_table(
        TableSchema::new("share_pages", vec!["id".into()]).with_unique_index(
            "share_token_uniq",
            vec!["token_hash".into()],
            None,
        ),
    )?;

    // 13. audit_log (append-only)
    store.register_table(TableSchema::new("audit_log", vec!["id".into()]))?;

    // 14. app_settings (key-value)
    store.register_table(TableSchema::new("app_settings", vec!["key".into()]))?;

    // 15. files (uploaded binary metadata)
    store.register_table(
        TableSchema::new("files", vec!["id".into()]).with_secondary_index(
            "files_owner_idx",
            vec!["owner_user_id".into()],
            None,
        ),
    )?;

    // 15b. positions (v2.1: admin-defined member positions + 3 built-in codes)
    store.register_table(
        TableSchema::new("positions", vec!["id".into()])
            .with_unique_index("positions_name_norm_uniq", vec!["name_norm".into()], None)
            .with_unique_index(
                "positions_code_uniq",
                vec!["code".into()],
                Some(Predicate::IsNotNull("code".into())),
            ),
    )?;

    // 16. idempotency_keys
    store.register_table(TableSchema::new(
        "idempotency_keys",
        vec!["user_id".into(), "endpoint".into(), "key".into()],
    ))?;

    // 17. settings (v1.15 compatibility table alongside app_settings)
    store.register_table(TableSchema::new("settings", vec!["key".into()]))?;

    // 18. webauthn_credentials
    store.register_table(
        TableSchema::new("webauthn_credentials", vec!["id".into()]).with_secondary_index(
            "webauthn_user_idx",
            vec!["user_id".into()],
            None,
        ),
    )?;

    // 19. auth_challenges
    store.register_table(
        TableSchema::new("auth_challenges", vec!["id".into()]).with_secondary_index(
            "challenges_user_idx",
            vec!["user_id".into()],
            None,
        ),
    )?;

    // 20. entry_revisions (v2.6: immutable modification history + attachments for time_entries & reimbursements)
    store.register_table(
        TableSchema::new("entry_revisions", vec!["id".into()]).with_secondary_index(
            "revisions_target_idx",
            vec!["target_kind".into(), "target_id".into()],
            None,
        ),
    )?;

    // 20. settlements (v2.7 append-only settlement headers; undone via undone_at)
    store.register_table(TableSchema::new("settlements", vec!["id".into()]))?;

    // 21. settlement_time_entry_lines (v2.7 settled time entry snapshots)
    store.register_table(
        TableSchema::new("settlement_time_entry_lines", vec!["id".into()])
            .with_secondary_index("stel_settlement_idx", vec!["settlement_id".into()], None)
            .with_secondary_index("stel_entry_idx", vec!["time_entry_id".into()], None),
    )?;

    // 22. settlement_reimbursement_lines (v2.7 settled reimbursement snapshots)
    store.register_table(
        TableSchema::new("settlement_reimbursement_lines", vec!["id".into()])
            .with_secondary_index("srl_settlement_idx", vec!["settlement_id".into()], None)
            .with_secondary_index("srl_reimb_idx", vec!["reimbursement_id".into()], None),
    )?;

    // 23. user_work_schedules (v2.8: personal default & per-project work schedules)
    store.register_table(
        TableSchema::new(
            "user_work_schedules",
            vec!["user_id".into(), "project_id".into()],
        )
        .with_secondary_index("uws_user_idx", vec!["user_id".into()], None),
    )?;

    // 24. user_project_pay_rates (v2.8.2: member × project active pay rates)
    store.register_table(
        TableSchema::new(
            "user_project_pay_rates",
            vec!["user_id".into(), "project_id".into()],
        )
        .with_secondary_index("uppr_user_idx", vec!["user_id".into()], None),
    )?;

    // 25. pay_rate_requests (v2.8.2: member-submitted pay-rate change requests awaiting admin approval)
    store.register_table(
        TableSchema::new("pay_rate_requests", vec!["id".into()])
            .with_secondary_index("prr_user_idx", vec!["user_id".into()], None)
            .with_secondary_index("prr_status_idx", vec!["status".into()], None),
    )?;

    Ok(())
}
