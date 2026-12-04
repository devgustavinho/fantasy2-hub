/**
 * Smoke: node src/modules/waha/outbound.selftest.js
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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const {
  PURPOSE_ANNOUNCE_FORWARD,
  LEGACY_MENTION_FOLLOWUP_TEXT,
  authorizeOutbound,
  checkGroupSendSlot,
  evaluateOutboundGate,
  isBannedGroupSendText,
  noteOutboundSuccess,
  ownerAlertChatId,
  resetOutboundStateForTests,
  resolveAnnounceForwardDest,
  shouldSendAlert,
  tryConsumeGroupSendSlot,
} = await import("./outbound.js");
const { isWahaSendPath, wahaFetch } = await import("./client.js");

const GROUP = "120363204757962029@g.us";
const DM = "5585111111111@c.us";
const TEST_GROUP = "120363999999999999@g.us";

resetOutboundStateForTests();

// --- gate: DM ok; grupo sem purpose → block; announce ok; kill switch ---
assert(
  evaluateOutboundGate({ chatId: DM, purpose: "dm" }).ok === true,
  "DM → ok",
);
assert(
  evaluateOutboundGate({ chatId: GROUP, purpose: "dm" }).ok === false,
  "grupo + dm → block",
);
assert(
  evaluateOutboundGate({ chatId: GROUP, purpose: "dm" }).reason ===
    "group_send_forbidden",
  "grupo + dm → group_send_forbidden",
);
assert(
  evaluateOutboundGate({
    chatId: GROUP,
    purpose: PURPOSE_ANNOUNCE_FORWARD,
  }).ok === true,
  "grupo + announce_forward → ok",
);
assert(
  evaluateOutboundGate({
    chatId: GROUP,
    purpose: PURPOSE_ANNOUNCE_FORWARD,
    groupSendEnabled: false,
  }).reason === "kill_switch",
  "kill switch → block announce",
);

// --- redirect de teste ---
assert(
  resolveAnnounceForwardDest(GROUP, "") === GROUP,
  "sem redirect → WAHA_GROUP_ID",
);
assert(
  resolveAnnounceForwardDest(GROUP, TEST_GROUP) === TEST_GROUP,
  "com WAHA_ANNOUNCE_FORWARD_TO → teste",
);

// --- rate limit 1/min 5/hora ---
resetOutboundStateForTests();
const t0 = 1_700_000_000_000;
assert(tryConsumeGroupSendSlot(GROUP, t0).ok === true, "1º envio ok");
assert(
  tryConsumeGroupSendSlot(GROUP, t0 + 1_000).reason === "rate_limit_minute",
  "2º no mesmo minuto → block",
);
assert(
  tryConsumeGroupSendSlot(GROUP, t0 + 61_000).ok === true,
  "após 61s → ok",
);

resetOutboundStateForTests();
for (let i = 0; i < 5; i++) {
  assert(
    tryConsumeGroupSendSlot(GROUP, t0 + i * 70_000).ok === true,
    `hora slot ${i + 1}`,
  );
}
assert(
  tryConsumeGroupSendSlot(GROUP, t0 + 5 * 70_000).reason === "rate_limit_hour",
  "6º na hora → block",
);

// check sem consumir + note após sucesso (fallback path)
resetOutboundStateForTests();
assert(checkGroupSendSlot(GROUP, t0).ok === true, "check sem consumir");
assert(checkGroupSendSlot(GROUP, t0).ok === true, "check de novo ainda ok");
noteOutboundSuccess(GROUP); // usa Date.now — força via tryConsume com clock
resetOutboundStateForTests();
assert(checkGroupSendSlot(GROUP, t0).ok === true, "check");
assert(tryConsumeGroupSendSlot(GROUP, t0).ok === true, "consume");
assert(checkGroupSendSlot(GROUP, t0 + 500).ok === false, "após consume → cheio");

// --- alerta dedupe ---
resetOutboundStateForTests();
assert(shouldSendAlert("rate_limit:g", t0) === true, "1º alerta");
assert(shouldSendAlert("rate_limit:g", t0 + 60_000) === false, "dedupe 1h");
assert(shouldSendAlert("rate_limit:g", t0 + 3_600_001) === true, "após cooldown");

assert(
  ownerAlertChatId("5585999999999,5585111111111") === "5585999999999@c.us",
  "alerta = 1º da SUMMARY_ALLOWLIST",
);
assert(ownerAlertChatId("") === "", "allowlist vazia → sem alerta");

// authorizeOutbound async
resetOutboundStateForTests();
const dmAuth = await authorizeOutbound({ chatId: DM, purpose: "dm", kind: "sendText" });
assert(dmAuth.ok === true, "authorize DM");
const bad = await authorizeOutbound({
  chatId: GROUP,
  purpose: "dm",
  kind: "sendText",
});
assert(bad.ok === false && bad.reason === "group_send_forbidden", "authorize grupo dm");

// --- ban follow-up legado (qualquer grafia) ---
assert(isBannedGroupSendText(LEGACY_MENTION_FOLLOWUP_TEXT) === true, "ban emdash");
assert(
  isBannedGroupSendText("Aviso acima - Atenção, moradores") === true,
  "ban hífen + maiúscula (relato Gustavo)",
);
assert(
  evaluateOutboundGate({
    chatId: GROUP,
    purpose: PURPOSE_ANNOUNCE_FORWARD,
    kind: "sendText",
    text: "Aviso acima - Atenção, moradores",
  }).reason === "banned_followup_text",
  "announce_forward + texto legado → block",
);
assert(
  evaluateOutboundGate({
    chatId: GROUP,
    purpose: PURPOSE_ANNOUNCE_FORWARD,
    kind: "sendText",
    text: "Horário da piscina amanhã",
  }).ok === true,
  "announce fallback com texto de aviso real → ok",
);

// --- wahaFetch send sem gate → ungated_send ---
assert(isWahaSendPath("/api/sendText") === true, "sendText é path de envio");
assert(isWahaSendPath("/api/default/lids/pn/x") === false, "lids não é send");
let ungated = null;
try {
  await wahaFetch("/api/sendText", {
    method: "POST",
    body: { session: "default", chatId: GROUP, text: "x" },
  });
} catch (err) {
  ungated = err;
}
assert(
  ungated?.code === "WAHA_OUTBOUND_BLOCKED" && ungated?.reason === "ungated_send",
  "wahaFetch POST sendText sem gate → ungated_send",
);

console.log("waha outbound.selftest: ok");
