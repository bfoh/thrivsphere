import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { LARK_SCOPES, larkConfig, missingVariables, monthlyCallLimit } from "./config";
import { open, seal, sign, verifySignature } from "./encryption";
import { checkImageUrl, isPublicAddress } from "./image-proxy";
import { authorizeUrl, checkCallback, newPkce } from "./lark-oauth";
import { config } from "./testing/setup";
import { NEW_MAIL_EVENT, larkSignature, readWebhook } from "./webhook";

beforeEach(() => {
  process.env.MAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

describe("settings", () => {
  it("names what is missing, never a value", () => {
    assert.deepEqual(missingVariables({ LARK_APP_ID: "x", LARK_APP_SECRET: " " } as never), ["LARK_APP_SECRET", "LARK_REDIRECT_URI", "MAIL_ENCRYPTION_KEY"]);
    assert.equal(larkConfig({} as never), null);
  });
  it("assumes the free plan's limit", () => {
    assert.equal(monthlyCallLimit({} as never), 10_000);
    assert.equal(monthlyCallLimit({ LARK_MONTHLY_CALL_LIMIT: "0" } as never), 0);
    assert.equal(monthlyCallLimit({ LARK_MONTHLY_CALL_LIMIT: "lots" } as never), 10_000);
  });
});

describe("token encryption", () => {
  it("opens only for the person it was sealed for", () => {
    const sealed = seal("u-secret", "lark:access:ann");
    assert.ok(!sealed.includes("u-secret"));
    assert.equal(open(sealed, "lark:access:ann"), "u-secret");
    assert.equal(open(sealed, "lark:access:bob"), null);
    assert.equal(open(sealed, "lark:refresh:ann"), null);
  });
  it("notices a changed value or a changed key", () => {
    const sealed = seal("u-secret", "x");
    const parts = sealed.split(".");
    const data = Buffer.from(parts[3], "base64url");
    data[0] ^= 1;
    assert.equal(open([...parts.slice(0, 3), data.toString("base64url")].join("."), "x"), null);
    process.env.MAIL_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString("base64");
    assert.equal(open(sealed, "x"), null);
  });
  it("refuses to work without a proper key", () => {
    delete process.env.MAIL_ENCRYPTION_KEY;
    assert.throws(() => seal("a", "b"), /not set/);
    process.env.MAIL_ENCRYPTION_KEY = "short";
    assert.throws(() => seal("a", "b"), /32 bytes/);
  });
  it("signs picture links so others can't be made up", () => {
    const s = sign("https://a.test/x.png", "image");
    assert.ok(verifySignature("https://a.test/x.png", "image", s));
    assert.ok(!verifySignature("https://a.test/y.png", "image", s));
    assert.ok(!verifySignature("https://a.test/x.png", "other", s));
    assert.ok(!verifySignature("https://a.test/x.png", "image", ""));
  });
});

describe("going to Lark and back", () => {
  it("asks with PKCE and the registered address", () => {
    const { verifier, challenge } = newPkce();
    assert.equal(crypto.createHash("sha256").update(verifier).digest("base64url"), challenge);
    const url = new URL(authorizeUrl(config, { state: "s1", challenge }));
    assert.equal(url.origin, "https://accounts.larksuite.com");
    assert.equal(url.searchParams.get("redirect_uri"), "https://thrivsphere.org/api/lark/callback");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("scope"), LARK_SCOPES.join(" "));
    assert.ok(!url.href.includes("secret_test") && !url.href.includes(verifier));
  });
  it("only accepts the person who left, with their own state, in time", () => {
    const cookie = JSON.stringify({ state: "s1", verifier: "v1", userId: "ann", expires: 1000 });
    assert.deepEqual(checkCallback(cookie, { state: "s1", userId: "ann", now: 900 }), { ok: true, verifier: "v1" });
    for (const [c, i] of [
      [cookie, { state: "s2", userId: "ann", now: 900 }],
      [cookie, { state: null, userId: "ann", now: 900 }],
      [cookie, { state: "s1", userId: "bob", now: 900 }],
      [cookie, { state: "s1", userId: "ann", now: 1001 }],
      [null, { state: "s1", userId: "ann", now: 900 }],
      ["junk", { state: "s1", userId: "ann", now: 900 }],
    ] as const) assert.deepEqual(checkCallback(c, i), { ok: false });
  });
});

describe("the webhook", () => {
  const keys = { verificationToken: "vtoken", encryptKey: "ekey" };
  const now = Date.UTC(2026, 11, 12);
  const encrypt = (payload: unknown) => {
    const iv = crypto.randomBytes(16);
    const c = crypto.createCipheriv("aes-256-cbc", crypto.createHash("sha256").update("ekey").digest(), iv);
    return JSON.stringify({ encrypt: Buffer.concat([iv, c.update(JSON.stringify(payload)), c.final()]).toString("base64") });
  };
  const signed = (body: string, at = now) => {
    const timestamp = String(at / 1000);
    return { timestamp, nonce: "n", signature: larkSignature({ timestamp, nonce: "n", encryptKey: "ekey", body }) };
  };
  const event = (over: object = {}) => ({ schema: "2.0", header: { event_type: NEW_MAIL_EVENT, token: "vtoken" }, event: { mail_address: "Info@thrivsphere.org", message_id: "m1" }, ...over });

  it("answers Lark's first check", () => {
    const body = encrypt({ type: "url_verification", challenge: "c1", token: "vtoken" });
    assert.deepEqual(readWebhook(body, { signature: null, timestamp: null, nonce: null }, keys, now), { kind: "challenge", challenge: "c1" });
    assert.equal(readWebhook(encrypt({ type: "url_verification", challenge: "c1", token: "wrong" }), signed(body), keys, now).kind, "refused");
  });
  it("reads a signed event and keeps only whose mailbox it is", () => {
    const body = encrypt(event());
    assert.deepEqual(readWebhook(body, signed(body), keys, now), { kind: "new_mail", address: "info@thrivsphere.org" });
  });
  it("refuses anything unsigned, changed, old, unencrypted or from elsewhere", () => {
    const body = encrypt(event());
    const good = signed(body);
    const reasons = [
      readWebhook(body, { ...good, signature: null }, keys, now),
      readWebhook(body, { ...good, signature: "0".repeat(64) }, keys, now),
      readWebhook(encrypt(event()), good, keys, now),
      readWebhook(body, good, keys, now + 11 * 60_000),
      readWebhook(JSON.stringify(event()), good, keys, now),
      readWebhook("nonsense", good, keys, now),
      readWebhook(body, good, { ...keys, encryptKey: "other" }, now),
    ];
    assert.ok(reasons.every((r) => r.kind === "refused"));
  });
  it("ignores other events", () => {
    const body = encrypt(event({ header: { event_type: "im.message.receive_v1", token: "vtoken" } }));
    assert.equal(readWebhook(body, signed(body), keys, now).kind, "ignored");
  });
});

describe("fetching a picture from the web", () => {
  it("stays away from private and reserved addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "not-an-ip"]) assert.equal(isPublicAddress(ip), false, ip);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
  });
  it("accepts only plain https addresses", () => {
    assert.ok(checkImageUrl("https://images.example.org/a.png"));
    for (const u of ["http://example.org/a.png", "https://user:pw@example.org/", "https://example.org:8443/", "https://localhost/", "https://metadata.google.internal/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "file:///etc/passwd", "nope"]) assert.equal(checkImageUrl(u), null, u);
  });
});
