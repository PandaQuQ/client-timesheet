//! Trusted proxy CIDR parsing and real client IP extraction
//! (matches `server/lib/trusted-proxies.ts` and `server/lib/ip.ts`).

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

#[derive(Debug, Clone)]
pub enum TrustedProxyEntry {
    V4 { net: u32, mask: u32 },
    V6 { net: u128, mask: u128 },
}

#[derive(Debug, Clone)]
pub struct TrustedProxies {
    entries: Vec<TrustedProxyEntry>,
}

const IPV4_MAPPED_PREFIX: u128 = 0x0000_0000_0000_0000_0000_ffff_0000_0000;
const IPV4_MAPPED_MASK: u128 = 0xffff_ffff_ffff_ffff_ffff_ffff_0000_0000;

impl TrustedProxies {
    /// Parse `TRUSTED_PROXIES` (comma-separated IPv4/IPv6 or CIDR).
    /// Rejects `::ffff:*`, `/0`, and any IPv6 CIDR overlapping `::ffff:0:0/96`.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let mut entries = Vec::new();
        for token in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            let lower = token.to_ascii_lowercase();
            if lower.starts_with("::ffff:") {
                return Err(format!(
                    "TRUSTED_PROXIES rejects IPv4-mapped IPv6 entry '{token}' (use bare IPv4)"
                ));
            }
            if let Some((ip_part, prefix_part)) = token.split_once('/') {
                let prefix: u32 = prefix_part
                    .parse()
                    .map_err(|_| format!("Invalid CIDR prefix in TRUSTED_PROXIES: '{token}'"))?;
                if prefix == 0 {
                    return Err(format!(
                        "TRUSTED_PROXIES rejects /0 catch-all range: '{token}'"
                    ));
                }
                let ip: IpAddr = ip_part
                    .parse()
                    .map_err(|_| format!("Invalid IP in TRUSTED_PROXIES: '{token}'"))?;
                match ip {
                    IpAddr::V4(v4) => {
                        if prefix > 32 {
                            return Err(format!("Invalid IPv4 prefix length: '{token}'"));
                        }
                        let mask = if prefix == 32 {
                            u32::MAX
                        } else {
                            u32::MAX << (32 - prefix)
                        };
                        let net = u32::from(v4) & mask;
                        entries.push(TrustedProxyEntry::V4 { net, mask });
                    }
                    IpAddr::V6(v6) => {
                        if prefix > 128 {
                            return Err(format!("Invalid IPv6 prefix length: '{token}'"));
                        }
                        let mask = if prefix == 128 {
                            u128::MAX
                        } else {
                            u128::MAX << (128 - prefix)
                        };
                        let net = u128::from(v6) & mask;
                        // Reject overlap with ::ffff:0:0/96
                        let common_mask = mask & IPV4_MAPPED_MASK;
                        if (net & common_mask) == (IPV4_MAPPED_PREFIX & common_mask) {
                            return Err(format!(
                                "TRUSTED_PROXIES rejects IPv6 range overlapping ::ffff:0:0/96: '{token}'"
                            ));
                        }
                        entries.push(TrustedProxyEntry::V6 { net, mask });
                    }
                }
            } else {
                let ip: IpAddr = token
                    .parse()
                    .map_err(|_| format!("Invalid IP in TRUSTED_PROXIES: '{token}'"))?;
                match ip {
                    IpAddr::V4(v4) => entries.push(TrustedProxyEntry::V4 {
                        net: u32::from(v4),
                        mask: u32::MAX,
                    }),
                    IpAddr::V6(v6) => {
                        if v6.to_ipv4_mapped().is_some() {
                            return Err(format!(
                                "TRUSTED_PROXIES rejects IPv4-mapped IPv6 entry '{token}'"
                            ));
                        }
                        entries.push(TrustedProxyEntry::V6 {
                            net: u128::from(v6),
                            mask: u128::MAX,
                        });
                    }
                }
            }
        }
        Ok(Self { entries })
    }

    pub fn contains(&self, peer_ip: &str) -> bool {
        let Some(ip) = normalize_ip(peer_ip) else {
            return false;
        };
        match ip {
            IpAddr::V4(v4) => {
                let n = u32::from(v4);
                self.entries.iter().any(|e| match *e {
                    TrustedProxyEntry::V4 { net, mask } => (n & mask) == net,
                    TrustedProxyEntry::V6 { .. } => false,
                })
            }
            IpAddr::V6(v6) => {
                let n = u128::from(v6);
                self.entries.iter().any(|e| match *e {
                    TrustedProxyEntry::V6 { net, mask } => (n & mask) == net,
                    TrustedProxyEntry::V4 { .. } => false,
                })
            }
        }
    }

    /// Resolve effective client IP: trusts `CF-Connecting-IP` only if the TCP peer
    /// is in `TRUSTED_PROXIES` and the header is a valid IP address.
    pub fn resolve_client_ip(&self, peer_ip: &str, cf_connecting_ip: Option<&str>) -> String {
        if self.contains(peer_ip) {
            if let Some(hdr) = cf_connecting_ip {
                if let Some(ip) = normalize_ip(hdr.trim()) {
                    return ip.to_string();
                }
            }
        }
        normalize_ip(peer_ip)
            .map(|ip| ip.to_string())
            .unwrap_or_else(|| peer_ip.to_string())
    }
}

/// Normalize IP string, unwrapping IPv4-mapped IPv6 (`::ffff:a.b.c.d` -> `a.b.c.d`).
pub fn normalize_ip(raw: &str) -> Option<IpAddr> {
    let ip: IpAddr = raw.trim().parse().ok()?;
    match ip {
        IpAddr::V4(v4) => Some(IpAddr::V4(v4)),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                Some(IpAddr::V4(v4))
            } else {
                Some(IpAddr::V6(v6))
            }
        }
    }
}

/// Rate-limit key helper: reduces IPv6 addresses to `/64` prefix.
pub fn rate_limit_ip_key(ip_str: &str) -> String {
    match normalize_ip(ip_str) {
        Some(IpAddr::V4(v4)) => v4.to_string(),
        Some(IpAddr::V6(v6)) => {
            let masked = u128::from(v6) & 0xffff_ffff_ffff_ffff_0000_0000_0000_0000;
            Ipv6Addr::from(masked).to_string()
        }
        None => Ipv4Addr::UNSPECIFIED.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_defaults_and_rejects_unsafe_ranges() {
        let tp = TrustedProxies::parse("127.0.0.1,::1,172.16.0.0/12").unwrap();
        assert!(tp.contains("127.0.0.1"));
        assert!(tp.contains("::ffff:127.0.0.1"));
        assert!(tp.contains("172.20.0.5"));
        assert!(!tp.contains("10.0.0.1"));
        assert_eq!(
            tp.resolve_client_ip("127.0.0.1", Some("203.0.113.9")),
            "203.0.113.9"
        );
        assert_eq!(
            tp.resolve_client_ip("198.51.100.2", Some("203.0.113.9")),
            "198.51.100.2"
        );

        assert!(TrustedProxies::parse("0.0.0.0/0").is_err());
        assert!(TrustedProxies::parse("::/0").is_err());
        assert!(TrustedProxies::parse("::ffff:127.0.0.1").is_err());
        assert!(TrustedProxies::parse("::/80").is_err());
    }
}
