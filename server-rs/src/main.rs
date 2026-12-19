use std::env;
use std::process;
use std::sync::Arc;

use timesheet_server::config::AppConfig;
use timesheet_server::http::serve_blocking;
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cfg = match AppConfig::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("config error: {e}");
            process::exit(2);
        }
    };

    match args.first().map(String::as_str) {
        Some("bootstrap-admin") => {
            let Some(email) = args.get(1) else {
                eprintln!("usage: timesheet-server bootstrap-admin <email>");
                process::exit(2);
            };
            let state = AppState::open(cfg).expect("open ledger-store");
            match state.bootstrap_admin(email) {
                Ok(code) => println!("{code}"),
                Err(e) => {
                    eprintln!("bootstrap-admin failed: {e}");
                    process::exit(1);
                }
            }
        }
        Some("reset-mfa") => {
            let Some(email) = args.get(1) else {
                eprintln!("usage: timesheet-server reset-mfa <email>");
                process::exit(2);
            };
            let state = AppState::open(cfg).expect("open ledger-store");
            if let Err(e) = state.reset_mfa(email) {
                eprintln!("reset-mfa failed: {e}");
                process::exit(1);
            }
        }
        Some("serve") | None => {
            let bind_addr = format!("{}:{}", cfg.host, cfg.port);
            let state = Arc::new(AppState::open(cfg).expect("open ledger-store"));
            let handler = Arc::new(move |req: &timesheet_server::http::Request| {
                dispatch(&state, req)
            });
            eprintln!("timesheet-server listening on http://{bind_addr}");
            if let Err(e) = serve_blocking(&bind_addr, handler) {
                eprintln!("server error: {e}");
                process::exit(1);
            }
        }
        _ => {
            eprintln!("usage: timesheet-server [serve | bootstrap-admin <email> | reset-mfa <email>]");
            process::exit(2);
        }
    }
}
