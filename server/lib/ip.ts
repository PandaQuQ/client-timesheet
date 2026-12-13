import type { IncomingMessage } from "node:http";

const stripMapped = normalizeMapped;

import { normalizeMapped, type TrustedProxies } from "./trusted-proxies";

/**
 * Real client IP (contract section 8 #14): CF-Connecting-IP is trusted only when the TCP peer is one of
 * TRUSTED_PROXIES (the cloudflared tunnel; exact IPs or CIDR ranges). Otherwise the peer address is used, so the header cannot be spoofed.
 */
export function clientIp(req: IncomingMessage, trustedProxies: TrustedProxies): string {
  const peer = stripMapped(req.socket.remoteAddress ?? "");
  const header = req.headers["cf-connecting-ip"];
  if (typeof header === "string" && header.trim() && trustedProxies.has(peer)) return stripMapped(header.trim());
  return peer || "unknown";
}

/** Expands an IPv6 address into 8 hextets; null when it is not valid IPv6. */
function expandIpv6(ip: string): string[] | null {
  const zone = ip.indexOf("%");
  const addr = zone >= 0 ? ip.slice(0, zone) : ip;
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string) => (s ? s.split(":") : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  // An embedded IPv4 tail counts as two hextets.
  const last = tail.length ? tail[tail.length - 1] : head[head.length - 1];
  if (last && last.includes(".")) {
    const o = last.split(".").map(Number);
    if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hex = [((o[0] << 8) | o[1]).toString(16), ((o[2] << 8) | o[3]).toString(16)];
    if (tail.length) tail.splice(tail.length - 1, 1, ...hex);
    else head.splice(head.length - 1, 1, ...hex);
  }
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (all.some((h) => !/^[0-9a-fA-F]{1,4}$/.test(h))) return null;
  return all.map((h) => h.toLowerCase().padStart(4, "0"));
}

/** Rate-limit key for an IP: IPv4 as is, IPv6 reduced to its /64 prefix (contract 1.9 auth_throttle). */
export function ipRateKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const h = expandIpv6(ip);
  return h ? h.slice(0, 4).join(":") + "::/64" : ip;
}
