import { BlockList, isIP } from "node:net";

/**
 * TRUSTED_PROXIES: exact IPs or CIDR ranges, IPv4 and IPv6 (PM 2026-12-13). Parsed once at startup into a
 * net.BlockList. IPv4-mapped IPv6 addresses (::ffff:172.18.0.3) are treated as their IPv4 address, so they match
 * IPv4 entries and ranges.
 */
export class TrustedProxies {
  private readonly list = new BlockList();

  private constructor(readonly entries: readonly string[]) {}

  /** Throws an Error naming the bad entry (entries are not secrets) when an entry is not a valid IP or CIDR. */
  static parse(entries: readonly string[]): TrustedProxies {
    const t = new TrustedProxies(entries);
    for (const raw of entries) {
      const entry = normalizeMapped(raw.trim());
      const slash = entry.indexOf("/");
      const addr = slash < 0 ? entry : entry.slice(0, slash);
      const family = isIP(addr);
      if (!family) throw new Error("TRUSTED_PROXIES: invalid entry " + JSON.stringify(raw) + " (expected an IPv4/IPv6 address or CIDR range)");
      const type = family === 4 ? "ipv4" : "ipv6";
      if (slash < 0) {
        t.list.addAddress(addr, type);
        continue;
      }
      const prefixText = entry.slice(slash + 1);
      const max = family === 4 ? 32 : 128;
      if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > max) {
        throw new Error("TRUSTED_PROXIES: invalid prefix in " + JSON.stringify(raw) + " (0-" + max + " for " + type + ")");
      }
      t.list.addSubnet(addr, Number(prefixText), type);
    }
    return t;
  }

  /** True when the socket peer address is a trusted proxy. Unparseable addresses are never trusted. */
  has(peer: string): boolean {
    const addr = normalizeMapped(stripZone(peer.trim()));
    const family = isIP(addr);
    if (!family) return false;
    return this.list.check(addr, family === 4 ? "ipv4" : "ipv6");
  }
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
