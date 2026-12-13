import { BlockList, isIP } from "node:net";

/**
 * TRUSTED_PROXIES: exact IPs or CIDR ranges, IPv4 and IPv6 (PM 2026-12-13). Parsed once at startup.
 * IPv4-mapped IPv6 source addresses (::ffff:172.18.0.3) are treated as their IPv4 address, so they match IPv4
 * entries and ranges.
 *
 * Security rules (P1, PM 2026-12-13). Node's BlockList lets some IPv6 subnets match IPv4 addresses: a subnet in
 * the IPv4-mapped space (::ffff:172.16.0.0/12) or any IPv6 subnet whose prefix is 80 bits or shorter (::/8,
 * ::/80) matches every IPv4 source, so anyone could spoof the client IP. Defences:
 * - IPv4 sources are checked only against IPv4 rules and IPv6 sources only against IPv6 rules (two BlockLists).
 * - Rejected at startup: any entry starting with "::ffff:" (exact or range; write plain IPv4 instead), any /0
 *   range, and any IPv6 range that overlaps the IPv4-mapped range ::ffff:0:0/96.
 */
export class TrustedProxies {
  private readonly v4 = new BlockList();
  private readonly v6 = new BlockList();

  private constructor(readonly entries: readonly string[]) {}

  /** Throws an Error naming the bad entry (entries are not secrets) when an entry is invalid or unsafe. */
  static parse(entries: readonly string[]): TrustedProxies {
    const t = new TrustedProxies(entries);
    for (const raw of entries) {
      const entry = raw.trim();
      const bad = (why: string) => new Error("TRUSTED_PROXIES: " + why + ": " + JSON.stringify(raw));
      if (/^::ffff:/i.test(entry)) throw bad("IPv4-mapped IPv6 entries are not allowed; write the plain IPv4 address or range");
      const slash = entry.indexOf("/");
      const addr = slash < 0 ? entry : entry.slice(0, slash);
      const family = isIP(addr);
      if (!family) throw bad("invalid entry (expected an IPv4/IPv6 address or CIDR range)");
      const type = family === 4 ? "ipv4" : "ipv6";
      const list = family === 4 ? t.v4 : t.v6;
      if (slash < 0) {
        list.addAddress(addr, type);
        continue;
      }
      const prefixText = entry.slice(slash + 1);
      const max = family === 4 ? 32 : 128;
      if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > max) throw bad("invalid prefix (0-" + max + " for " + type + ")");
      const prefix = Number(prefixText);
      if (prefix === 0) throw bad("a /0 range would trust every source and is not allowed");
      if (family === 6 && overlapsMappedRange(addr, prefix)) {
        throw bad("IPv6 range overlaps the IPv4-mapped range ::ffff:0:0/96 and is not allowed");
      }
      list.addSubnet(addr, prefix, type);
    }
    return t;
  }

  /** True when the socket peer address is a trusted proxy. Unparseable addresses are never trusted. */
  has(peer: string): boolean {
    const addr = normalizeMapped(stripZone(peer.trim()));
    const family = isIP(addr);
    if (family === 4) return this.v4.check(addr, "ipv4");
    if (family === 6) return this.v6.check(addr, "ipv6");
    return false;
  }
}

/**
 * True when the IPv6 subnet overlaps ::ffff:0:0/96: the subnet contains ::ffff:0:0 (covers prefixes <= 80 and
 * the mapped range itself), or the subnet starts inside the mapped range (prefix > 96, e.g. ::ffff:8000:0/97).
 */
function overlapsMappedRange(addr: string, prefix: number): boolean {
  const subnet = new BlockList();
  subnet.addSubnet(addr, prefix, "ipv6");
  if (subnet.check("::ffff:0:0", "ipv6") || subnet.check("::ffff:0.0.0.0", "ipv6")) return true;
  const mapped = new BlockList();
  mapped.addSubnet("::ffff:0:0", 96, "ipv6");
  return mapped.check(addr, "ipv6");
}

function stripZone(ip: string): string {
  const i = ip.indexOf("%");
  return i < 0 ? ip : ip.slice(0, i);
}

/** ::ffff:a.b.c.d -> a.b.c.d (only the dotted form Node reports for dual-stack sockets). */
export function normalizeMapped(ip: string): string {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  return m && isIP(m[1]) === 4 ? m[1] : ip;
}
