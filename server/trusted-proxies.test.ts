import { test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { TrustedProxies } from "./lib/trusted-proxies";
import { clientIp } from "./lib/ip";
import { loadConfig, ConfigError } from "./config";

const req = (remoteAddress: string, header?: string) =>
  ({ socket: { remoteAddress }, headers: header === undefined ? {} : { "cf-connecting-ip": header } }) as unknown as IncomingMessage;

test("exact IPv4 and IPv6 entries match only themselves", () => {
  const t = TrustedProxies.parse(["10.0.0.5", "fd00::1"]);
  assert.equal(t.has("10.0.0.5"), true);
  assert.equal(t.has("10.0.0.6"), false);
  assert.equal(t.has("fd00::1"), true);
  assert.equal(t.has("FD00:0:0:0:0:0:0:1"), true, "IPv6 spelling does not matter");
  assert.equal(t.has("fd00::2"), false);
});

test("IPv4 CIDR: inside matches, outside does not", () => {
  const t = TrustedProxies.parse(["172.16.0.0/12"]);
  for (const ip of ["172.16.0.0", "172.18.0.3", "172.31.255.255"]) assert.equal(t.has(ip), true, ip);
  for (const ip of ["172.15.255.255", "172.32.0.0", "10.0.0.1"]) assert.equal(t.has(ip), false, ip);
});

test("IPv6 CIDR: inside matches, outside does not", () => {
  const t = TrustedProxies.parse(["fd00::/8"]);
  assert.equal(t.has("fd12:3456::1"), true);
  assert.equal(t.has("fdff:ffff::9"), true);
  assert.equal(t.has("fc00::1"), false);
  assert.equal(t.has("2001:db8::1"), false);
});

test("IPv4-mapped IPv6 peer addresses match IPv4 entries and ranges", () => {
  assert.equal(TrustedProxies.parse(["172.16.0.0/12"]).has("::ffff:172.18.0.3"), true);
  assert.equal(TrustedProxies.parse(["172.16.0.0/12"]).has("::ffff:192.168.0.3"), false);
  assert.equal(TrustedProxies.parse(["10.0.0.5"]).has("::ffff:10.0.0.5"), true);
  assert.equal(TrustedProxies.parse(["::ffff:10.0.0.5"]).has("10.0.0.5"), true, "mapped entry");
  assert.equal(clientIp(req("::ffff:172.18.0.3", "203.0.113.9"), TrustedProxies.parse(["172.16.0.0/12"])), "203.0.113.9");
});

test("default TRUSTED_PROXIES is unchanged: loopback only", () => {
  const d = loadConfig({}, () => {}).trustedProxies;
  assert.equal(d.has("127.0.0.1"), true);
  assert.equal(d.has("::1"), true);
  assert.equal(d.has("::ffff:127.0.0.1"), true);
  assert.equal(d.has("172.18.0.3"), false);
  assert.equal(d.has("127.0.0.2"), false);
  assert.equal(clientIp(req("127.0.0.1", "203.0.113.9"), d), "203.0.113.9");
  assert.equal(clientIp(req("172.18.0.3", "203.0.113.9"), d), "172.18.0.3");
});

test("invalid TRUSTED_PROXIES entries stop config loading with a clear error", () => {
  for (const bad of ["not-an-ip", "172.16.0.0/33", "fd00::/129", "10.0.0.0/", "10.0.0.0/abc", "999.1.1.1", "10.0.0.0/12/3"]) {
    assert.throws(
      () => loadConfig({ TRUSTED_PROXIES: "127.0.0.1," + bad }, () => {}),
      (e: unknown) => e instanceof ConfigError && e.message.startsWith("TRUSTED_PROXIES:") && e.message.includes(bad),
      bad,
    );
  }
  const ok = loadConfig({ TRUSTED_PROXIES: "172.16.0.0/12, fd00::/8 ,10.0.0.5" }, () => {}).trustedProxies;
  assert.equal(ok.has("172.20.0.1") && ok.has("fd00::5") && ok.has("10.0.0.5"), true);
});

test("CF-Connecting-IP from an untrusted source is ignored; from a trusted CIDR it is used", () => {
  const t = TrustedProxies.parse(["172.16.0.0/12", "fd00::/8"]);
  assert.equal(clientIp(req("172.18.0.3", "203.0.113.9"), t), "203.0.113.9");
  assert.equal(clientIp(req("fd00::7", "2001:db8::42"), t), "2001:db8::42");
  assert.equal(clientIp(req("192.168.1.9", "203.0.113.9"), t), "192.168.1.9", "untrusted peer: header ignored");
  assert.equal(clientIp(req("::ffff:192.168.1.9", "203.0.113.9"), t), "192.168.1.9");
  assert.equal(clientIp(req("2001:db8::1", "203.0.113.9"), t), "2001:db8::1");
  assert.equal(clientIp(req("172.18.0.3"), t), "172.18.0.3", "no header: peer");
  assert.equal(clientIp(req("172.18.0.3", "  "), t), "172.18.0.3", "blank header: peer");
  assert.equal(TrustedProxies.parse([]).has("127.0.0.1"), false, "empty list trusts nobody");
  assert.equal(t.has("garbage"), false);
});
