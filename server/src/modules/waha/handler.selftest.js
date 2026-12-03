/**
 * Smoke (mínimo env, sem WAHA): node src/modules/waha/handler.selftest.js
 *
 * Garante: reply só em `message`; announce → forward só no chat certo,
 * sem fromMe / message.any; dedupe via claim simulado.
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
  };
  for (const [k, v] of Object.entries(defaults)) {
    if (!process.env[k]) process.env[k] = v;
  }
}

stubEnv();

const { shouldForwardAnnounce } = await import("./detect.js");

function shouldReply(eventName, fromMe) {
  if (fromMe) return false;
  if (eventName === "message.any") return false;
  return eventName === "message";
}

/**
 * Dedupe: primeiro claim ganha; retry com mesmo id não reenvia.
 * @param {Set<string>} claimed
 * @param {string} messageId
 */
function tryClaim(claimed, messageId) {
  const id = String(messageId || "").trim();
  if (!id) return false;
  if (claimed.has(id)) return false;
  claimed.add(id);
  return true;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const ANNOUNCE = "120363291705402937@g.us";
const RESIDENTS = "120363204757962029@g.us";

assert(shouldReply("message", false) === true, "message inbound → reply");
assert(shouldReply("message", true) === false, "message fromMe → no reply");
assert(shouldReply("message.any", false) === false, "message.any inbound → store only");
assert(shouldReply("message.any", true) === false, "message.any fromMe → store only");
assert(shouldReply("session.status", false) === false, "other event → no reply");

// Chat filter
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: false,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === true,
  "announce chat → forward",
);
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: false,
    chatId: RESIDENTS,
    announceGroupId: ANNOUNCE,
  }) === false,
  "residents chat → no announce forward",
);
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: false,
    chatId: ANNOUNCE,
    announceGroupId: "",
  }) === false,
  "env vazia → feature off",
);

// fromMe
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: true,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === false,
  "announce fromMe → no forward",
);

// message.any (evita dupe com message)
assert(
  shouldForwardAnnounce({
    eventName: "message.any",
    fromMe: false,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === false,
  "message.any → no forward",
);

// Dedupe por message id
const claimed = new Set();
const mid = "false_120363291705402937@g.us_AAAA";
assert(tryClaim(claimed, mid) === true, "primeiro claim → envia");
assert(tryClaim(claimed, mid) === false, "retry mesmo id → não reenvia");
assert(tryClaim(claimed, mid + "_B") === true, "outro id → envia");

console.log("waha handler.selftest: ok");
