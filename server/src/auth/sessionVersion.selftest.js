/**
 * Selftest: bump de session_version + signSession embute sv + revoke-all-access.
 * Rode: node src/auth/sessionVersion.selftest.js
 */
import assert from "node:assert/strict";
import Database from "better-sqlite3";

Object.assign(process.env, {
  NODE_ENV: "development",
  DATABASE_PATH: ":memory:",
  JWT_SECRET: "selftest-jwt-secret-32chars!!",
  CORS_ORIGIN: "http://localhost:5173",
  VAPID_PUBLIC_KEY: "vapid-public-selftest",
  VAPID_PRIVATE_KEY: "vapid-private-selftest",
  VAPID_SUBJECT: "mailto:selftest@example.com",
  R2_ACCOUNT_ID: "acct",
  R2_ACCESS_KEY_ID: "key",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_NAME: "bucket",
  R2_PUBLIC_URL: "https://example.com",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Fantasy 2 <noreply@example.com>",
});

const { signSession, verifySession } = await import("./jwt.js");
const { revokeAllAccess } = await import("../../scripts/revoke-all-access.js");
const { PUBLIC_ACCESS_GONE_MESSAGE, rejectPublicAccess } = await import("./publicAccess.js");

{
  const token0 = signSession({ sub: "u1", sv: 0 });
  const payload0 = verifySession(token0);
  assert.equal(payload0.sub, "u1");
  assert.equal(payload0.sv, 0);

  const legacy = signSession({ sub: "u1" });
  assert.equal(verifySession(legacy).sv, 0);
}

{
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL DEFAULT 'x',
      role TEXT NOT NULL DEFAULT 'morador',
      session_version INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      scopes TEXT NOT NULL DEFAULT '["mcp"]',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      last_used_at TEXT,
      expires_at TEXT,
      revoked_at TEXT
    );
    CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL
    );
    INSERT INTO users (id, name, email, session_version) VALUES ('u1', 'Gustavo', 'g@example.com', 0);
    INSERT INTO api_tokens (id, user_id, name, prefix, token_hash)
      VALUES ('t1', 'u1', 'mcp', 'f2h_abcd', 'hash');
    INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
      VALUES ('p1', 'u1', 'https://push.example/1', 'k', 'a');
  `);

  const dry = revokeAllAccess(db, { alsoApiTokens: true, alsoPush: true, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.apiTokensRevoked, 1);
  assert.equal(dry.pushDeleted, 1);
  assert.equal(db.prepare("SELECT session_version FROM users WHERE id = 'u1'").get().session_version, 0);

  const live = revokeAllAccess(db, { alsoApiTokens: true, alsoPush: true });
  assert.equal(live.usersTouched, 1);
  assert.equal(live.sessionVersionBump, 1);
  assert.equal(live.apiTokensRevoked, 1);
  assert.equal(live.pushDeleted, 1);

  const sv = db.prepare("SELECT session_version FROM users WHERE id = 'u1'").get().session_version;
  assert.equal(sv, 1);
  assert.ok(db.prepare("SELECT revoked_at FROM api_tokens WHERE id = 't1'").get().revoked_at);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").get().c, 0);

  const token1 = signSession({ sub: "u1", sv });
  assert.equal(verifySession(token1).sv, 1);
  assert.notEqual(verifySession(signSession({ sub: "u1", sv: 0 })).sv, sv);
}

{
  assert.ok(PUBLIC_ACCESS_GONE_MESSAGE.includes("descontinuado"));
  const res = {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  rejectPublicAccess({}, res);
  assert.equal(res.statusCode, 410);
  assert.equal(res.body.code, "public_access_discontinued");
}

console.log("sessionVersion.selftest: ok");
