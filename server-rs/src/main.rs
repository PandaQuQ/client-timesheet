use std::env;
use std::process;
use std::sync::Arc;

use timesheet_server::config::AppConfig;
use timesheet_server::http::serve_blocking;
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("serve");
    let config = match AppConfig::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("invalid config: {e}");
            process::exit(1);
        }
    };
    let state = match AppState::open(config) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("failed to open ledger-store: {e}");
            process::exit(1);
        }
    };

    match cmd {
        "serve" => {
            let bind = format!("{}:{}", state.config.host, state.config.port);
            eprintln!("timesheet-server listening on http://{bind}");
            let st = Arc::clone(&state);
            if let Err(e) = serve_blocking(&bind, Arc::new(move |req: &timesheet_server::http::Request| dispatch(&st, req))) {
                eprintln!("server error: {e}");
                process::exit(1);
            }
        }
        "bootstrap-admin" => {
            let Some(email) = parse_email_arg(&args[1..]) else {
                eprintln!("usage: timesheet-server bootstrap-admin --email <email>");
                process::exit(2);
            };
            match state.bootstrap_admin(email) {
                Ok(code) => println!("Bootstrap admin registration code for {email}:\n{code}"),
                Err(e) => {
                    eprintln!("bootstrap-admin failed: {e}");
                    process::exit(1);
                }
            }
        }
        "reset-mfa" => {
            let Some(email) = parse_email_arg(&args[1..]) else {
                eprintln!("usage: timesheet-server reset-mfa --email <email>");
                process::exit(2);
            };
            match state.reset_mfa(email) {
                Ok(()) => println!("MFA reset for {email}"),
                Err(e) => {
                    eprintln!("reset-mfa failed: {e}");
                    process::exit(1);
                }
            }
        }
        other => {
            eprintln!("unknown subcommand: {other}");
            process::exit(2);
        }
    }
}

fn parse_email_arg(rest: &[String]) -> Option<&str> {
    if rest.len() >= 2 && rest[0] == "--email" {
        return Some(rest[1].as_str());
    }
    if let Some(first) = rest.first() {
        if let Some(v) = first.strip_prefix("--email=") {
            return Some(v);
        }
        return Some(first.as_str());
    }
    None
}
