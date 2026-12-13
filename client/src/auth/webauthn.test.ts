import "../test-dom";
import { test } from "node:test";
import assert from "node:assert/strict";
import { b64uToBytes, bytesToB64u, parseCreationOptions, parseRequestOptions } from "./webauthn";

test("base64url round trip, no padding, url-safe alphabet", () => {
  const bytes = new Uint8Array([251, 255, 254, 0, 1, 2, 3]);
  const s = bytesToB64u(bytes.buffer);
  assert.equal(s, "-__-AAECAw");
  assert.deepEqual([...b64uToBytes(s)], [...bytes]);
});

test("creation options: challenge, user.id and excludeCredentials become bytes; other fields pass through; wrappers are unwrapped", () => {
  const json = {
    challenge: "AQID",
    rp: { name: "x", id: "example.test" },
    user: { id: "BAUG", name: "a@example.test", displayName: "A" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    excludeCredentials: [{ type: "public-key", id: "BwgJ" }],
    authenticatorSelection: { userVerification: "required" },
  };
  for (const wrapped of [json, { publicKey: json }, { options: json }]) {
    const o = parseCreationOptions(wrapped);
    assert.deepEqual([...new Uint8Array(o.challenge as ArrayBuffer)], [1, 2, 3]);
    assert.deepEqual([...new Uint8Array(o.user.id as ArrayBuffer)], [4, 5, 6]);
    assert.deepEqual([...new Uint8Array(o.excludeCredentials![0].id as ArrayBuffer)], [7, 8, 9]);
    assert.equal(o.rp.id, "example.test");
    assert.equal(o.authenticatorSelection?.userVerification, "required");
  }
  assert.throws(() => parseCreationOptions({ challenge: "AQID" }));
  assert.throws(() => parseCreationOptions("nope"));
});

test("request options: challenge and allowCredentials become bytes", () => {
  const o = parseRequestOptions({ challenge: "AQID", rpId: "example.test", allowCredentials: [{ type: "public-key", id: "BwgJ" }], userVerification: "required" });
  assert.deepEqual([...new Uint8Array(o.challenge as ArrayBuffer)], [1, 2, 3]);
  assert.deepEqual([...new Uint8Array(o.allowCredentials![0].id as ArrayBuffer)], [7, 8, 9]);
  assert.equal(o.rpId, "example.test");
  assert.equal(parseRequestOptions({ challenge: "AQID" }).allowCredentials, undefined);
  assert.throws(() => parseRequestOptions({}));
});
