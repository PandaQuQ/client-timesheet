//! Exact port of `server/security-headers.ts` (contract section 8 #9 & #10).

pub const TURNSTILE_ORIGIN: &str = "https://challenges.cloudflare.com";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HtmlEntry {
    App,
    Login,
    Register,
    Redeem,
    Share,
}

impl HtmlEntry {
    pub fn file_rel_path(self) -> &'static str {
        match self {
            Self::App => "index.html",
            Self::Login => "login/index.html",
            Self::Register => "register/index.html",
            Self::Redeem => "redeem/index.html",
            Self::Share => "s/index.html",
        }
    }

    fn allows_turnstile(self) -> bool {
        matches!(self, Self::Login | Self::Register | Self::Redeem)
    }
}

pub fn entry_for_path(pathname: &str) -> Option<HtmlEntry> {
    if pathname == "/s" || pathname == "/s/" {
        return None;
    }
    if pathname.starts_with("/s/") {
        return Some(HtmlEntry::Share);
    }
    let trimmed = if pathname.len() > 1 {
        pathname.trim_end_matches('/')
    } else {
        pathname
    };
    match trimmed {
        "/" | "/index.html" => Some(HtmlEntry::App),
        "/login" | "/login/index.html" => Some(HtmlEntry::Login),
        "/register" | "/register/index.html" => Some(HtmlEntry::Register),
        "/redeem" | "/redeem/index.html" => Some(HtmlEntry::Redeem),
        _ => None,
    }
}

pub fn csp_for(entry: Option<HtmlEntry>) -> String {
    let turnstile = entry.is_some_and(HtmlEntry::allows_turnstile);
    let mut parts = vec![
        "default-src 'self'".to_string(),
        if turnstile {
            format!("script-src 'self' {TURNSTILE_ORIGIN}")
        } else {
            "script-src 'self'".to_string()
        },
        "style-src 'self'".to_string(),
        "style-src-attr 'unsafe-inline'".to_string(),
        "img-src 'self' data:".to_string(),
        "connect-src 'self'".to_string(),
        "frame-ancestors 'none'".to_string(),
        "base-uri 'none'".to_string(),
        "form-action 'self'".to_string(),
        "object-src 'none'".to_string(),
    ];
    if turnstile {
        parts.push(format!("frame-src {TURNSTILE_ORIGIN}"));
    }
    parts.join("; ")
}

pub fn base_headers() -> Vec<(String, String)> {
    vec![
        (
            "Strict-Transport-Security".into(),
            "max-age=31536000; includeSubDomains".into(),
        ),
        ("X-Content-Type-Options".into(), "nosniff".into()),
        ("Cross-Origin-Opener-Policy".into(), "same-origin".into()),
        (
            "Referrer-Policy".into(),
            "strict-origin-when-cross-origin".into(),
        ),
        (
            "Permissions-Policy".into(),
            "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()".into(),
        ),
        ("Content-Security-Policy".into(), csp_for(None)),
    ]
}

pub fn html_headers(entry: HtmlEntry) -> Vec<(String, String)> {
    let mut h = base_headers();
    set_header(&mut h, "Content-Security-Policy", csp_for(Some(entry)));
    if entry == HtmlEntry::Share {
        set_header(&mut h, "Referrer-Policy", "no-referrer".into());
        set_header(&mut h, "X-Robots-Tag", "noindex, nofollow".into());
        set_header(&mut h, "Cache-Control", "no-store".into());
    } else {
        set_header(&mut h, "Cache-Control", "no-cache".into());
    }
    h
}

pub fn set_header(headers: &mut Vec<(String, String)>, name: &str, value: String) {
    if let Some((_, v)) = headers
        .iter_mut()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
    {
        *v = value;
    } else {
        headers.push((name.to_string(), value));
    }
}
