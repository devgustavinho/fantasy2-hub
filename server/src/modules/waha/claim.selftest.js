/**
 * Smoke com SQLite :memory: — claim atômico do forward sob concorrência.
 * node src/modules/waha/claim.selftest.js
 */
function stubEnv() {
  const defaults = {
    JWT_SECRET: "1234567890123456",
    CORS_ORIGIN: "http://localhost:5173",
    VAPID_PUBLIC_KEY: "x",
    VAPID_PRIVATE_KEY: "x",
    VAPID_SUBJECT: "mailto:t@t.com",
    R2_ACCOUNT_ID: "x",
    R2_ACCESS_KEY_ID: "x",
    R2_SECRET_ACCESS_KEY: "x",
    R2_BUCKET_NAME: "x",
    R2_PUBLIC_URL: "https://example.com",
    RESEND_API_KEY: "x",
    EMAIL_FROM: "Test <t@example.com>",
    DATABASE_PATH: ":memory:",
  };
  for (const [k, v] of Object.entries(defaults)) {
    process.env[k] = v;
  }
}

stubEnv();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const { sqlite } = await import("../../db/client.js");
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS waha_inbound_claims (
    message_id TEXT PRIMARY KEY,
    claimed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    action TEXT
  );
`);

const { claimInboundMessage, releaseInboundClaim } = await import("./claim.js");
const { announceClaimKey } = await import("./detect.js");

const GROUP = "120363204757962029@g.us";
const idA = `false_${GROUP}_AAA111`;
const idAVar = `false_${GROUP}_AAA111_5585111111111@lid`;

const keyA = announceClaimKey(idA);
assert(keyA === announceClaimKey(idAVar), "mesma chave p/ variante");
assert(claimInboundMessage(keyA, "announce_forward") === true, "1º forward");
assert(claimInboundMessage(announceClaimKey(idAVar), "announce_forward") === false, "variante duplicate");

assert(releaseInboundClaim(keyA) === true, "release");
assert(claimInboundMessage(keyA, "announce_forward") === true, "retry após release");

const raceKey = "announce:RACE999";
const results = await Promise.all(
  Array.from({ length: 24 }, () =>
    Promise.resolve().then(() => claimInboundMessage(raceKey, "announce_forward")),
  ),
);
assert(results.filter(Boolean).length === 1, "concorrência: só 1 win");

let forwards = 0;
async function handle(messageId) {
  const ck = announceClaimKey(messageId);
  if (!claimInboundMessage(ck, "announce_forward")) return "dup";
  forwards += 1;
  return "ok";
}
const events = [
  `false_${GROUP}_CCC333`,
  `false_${GROUP}_CCC333`,
  `false_${GROUP}_CCC333_5585222222222@lid`,
  `false_${GROUP}_CCC333`,
];
await Promise.all(events.map((id) => handle(id)));
assert(forwards === 1, `só 1 forward, veio ${forwards}`);

console.log("waha claim.selftest: ok");
