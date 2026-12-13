import { test } from "node:test";
import assert from "node:assert/strict";
import { isAtRoute, nextFromSearch, safeNext, withNext } from "./routes";

test("safeNext keeps same-origin paths with query and hash", () => {
  assert.equal(safeNext("/"), "/");
  assert.equal(safeNext("/records"), "/records");
  assert.equal(safeNext("/records?month=2026-12#top"), "/records?month=2026-12#top");
  assert.equal(safeNext("/s/abc"), "/s/abc");
});

test("safeNext rejects anything that could leave the origin or loop", () => {
  const bad = [
    "",
    "records",
    "//evil.example",
    "//evil.example/x",
    "/\\evil.example",
    "/\\/evil.example",
    "https://evil.example/x",
    "javascript:alert(1)",
    "/%0d%0a",
    "/a\nb",
    "/a\tb",
    "/login",
    "/login/",
    "/login?step=mfa",
    "/register",
    "/redeem",
    "/api/me",
    "/api",
    " /records",
    "/" + "a".repeat(2100),
  ];
  for (const b of bad) assert.equal(safeNext(b), null, JSON.stringify(b));
  assert.equal(safeNext(null), null);
  assert.equal(safeNext(undefined), null);
});

test("nextFromSearch reads and validates the next param", () => {
  assert.equal(nextFromSearch("?next=%2Frecords%3Fa%3D1"), "/records?a=1");
  assert.equal(nextFromSearch("?next=https%3A%2F%2Fevil.example"), null);
  assert.equal(nextFromSearch("?step=mfa"), null);
});

test("withNext adds the current page, not the home page, and never an unsafe one", () => {
  assert.equal(withNext("/login", { pathname: "/", search: "" }), "/login");
  assert.equal(withNext("/login", { pathname: "/records", search: "?x=1" }), "/login?next=%2Frecords%3Fx%3D1");
  assert.equal(withNext("/login?step=mfa", { pathname: "/records", search: "" }), "/login?step=mfa&next=%2Frecords");
  assert.equal(withNext("/login?step=enroll", { pathname: "/login", search: "?step=mfa&next=%2Frecords" }), "/login?step=enroll&next=%2Frecords");
  assert.equal(withNext("/login?step=enroll", { pathname: "/login", search: "?step=mfa&next=%2F%2Fevil.example" }), "/login?step=enroll");
});

test("isAtRoute compares the path and step only", () => {
  assert.equal(isAtRoute({ pathname: "/login", search: "?step=mfa&next=%2Fa" }, "/login?step=mfa"), true);
  assert.equal(isAtRoute({ pathname: "/login/", search: "?step=enroll" }, "/login?step=enroll"), true);
  assert.equal(isAtRoute({ pathname: "/login", search: "?step=mfa" }, "/login?step=enroll"), false);
  assert.equal(isAtRoute({ pathname: "/login", search: "?step=mfa" }, "/login?reason=expired"), false);
  assert.equal(isAtRoute({ pathname: "/login", search: "?reason=expired" }, "/login?reason=expired"), true);
  assert.equal(isAtRoute({ pathname: "/", search: "" }, "/login"), false);
});
