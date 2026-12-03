/**
 * Smoke com SQLite :memory: — claim atômico sob concorrência.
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

const {
  claimInboundMessage,
  releaseInboundClaim,
} = await import("./claim.js");
const {
  announceClaimKey,
  announceMentionClaimKey,
} = await import("./detect.js");

const GROUP = "120363204757962029@g.us";
const idA = `false_${GROUP}_AAA111`;
const idAWithParticipant = `false_${GROUP}_AAA111_5585111111111@lid`;
const idB = `false_${GROUP}_BBB222`;

const keyA = announceClaimKey(idA);
const keyA2 = announceClaimKey(idAWithParticipant);
assert(keyA === keyA2, "claim key ignora sufixo participant");
assert(keyA === "announce:AAA111", `keyA=${keyA}`);
assert(
  announceMentionClaimKey(idA) === "announce:AAA111:mention",
  "mention claim key",
);

assert(claimInboundMessage(keyA, "announce_forward") === true, "1º claim forward");
assert(claimInboundMessage(keyA2, "announce_forward") === false, "mesmo aviso (id variante) → duplicate");
assert(claimInboundMessage(announceClaimKey(idB), "announce_forward") === true, "outro aviso → ok");

const mentionKey = `${keyA}:mention`;
assert(claimInboundMessage(mentionKey, "announce_mention") === true, "1º mention claim");
assert(claimInboundMessage(mentionKey, "announce_mention") === false, "2º mention → duplicate");

assert(releaseInboundClaim(mentionKey) === true, "release mention");
assert(claimInboundMessage(mentionKey, "announce_mention") === true, "retry mention após release");

// Concorrência: N claims no mesmo key — só 1 vence (better-sqlite3 serializa).
const raceKey = "announce:RACE999";
const n = 24;
const results = await Promise.all(
  Array.from({ length: n }, () =>
    Promise.resolve().then(() => claimInboundMessage(raceKey, "announce_forward")),
  ),
);
const wins = results.filter(Boolean).length;
assert(wins === 1, `concorrência: esperado 1 win, veio ${wins}`);

// Simula message + message.any + reentrega com ids variantes → 1 forward + 1 mention
const pipeline = { forward: 0, mention: 0 };
async function handleAnnounceEvent(messageId) {
  const ck = announceClaimKey(messageId);
  if (!claimInboundMessage(ck, "announce_forward")) return "dup_forward";
  pipeline.forward += 1;
  const mk = `${ck}:mention`;
  if (!claimInboundMessage(mk, "announce_mention")) return "dup_mention";
  pipeline.mention += 1;
  return "ok";
}

const events = [
  `false_${GROUP}_CCC333`,
  `false_${GROUP}_CCC333`, // reentrega
  `false_${GROUP}_CCC333_5585222222222@lid`, // message.any / variante
  `false_${GROUP}_CCC333`,
];
const outcomes = await Promise.all(events.map((id) => handleAnnounceEvent(id)));
assert(pipeline.forward === 1, `pipeline forward=${pipeline.forward}`);
assert(pipeline.mention === 1, `pipeline mention=${pipeline.mention}`);
assert(outcomes.filter((o) => o === "ok").length === 1, "só um ok no pipeline");

console.log("waha claim.selftest: ok");
