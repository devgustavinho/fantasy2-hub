/**
 * Smoke (mínimo env, sem WAHA): node src/modules/waha/handler.selftest.js
 *
 * Garante: reply só em `message`; announce → forward só no chat certo,
 * sem fromMe / message.any; dedupe via claim simulado;
 * pós-forward monta sendText com mentions:["all"]; @all não é RAG;
 * echo forward/@all e reply ao aviso não caem no RAG.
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

const {
  detectIsForwarded,
  extractWahaMessageId,
  isAddressedToBot,
  isAnnounceBotOutbound,
  isEveryoneMention,
  resolveChatId,
  shouldForwardAnnounce,
  shouldSkipAnnounceRelatedRag,
  wahaMessageIdsMatch,
  wahaStanzaKey,
} = await import("./detect.js");
const {
  ANNOUNCE_MENTION_ALL_TEXT,
  buildSendTextBody,
} = await import("./client.js");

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

/** Só menciona todos após forward/fallback ok (não em skip/erro). */
function shouldMentionAllAfterAnnounce(result) {
  return Boolean(result?.ok) && result?.action === "announce_forward";
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const ANNOUNCE = "120363291705402937@g.us";
const RESIDENTS = "120363204757962029@g.us";
const bot = "5585999999999";
const meId = `${bot}@c.us`;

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

// Pós-forward → mention all (só se ok)
assert(
  shouldMentionAllAfterAnnounce({ ok: true, action: "announce_forward", via: "forward" }) ===
    true,
  "forward ok → mention all",
);
assert(
  shouldMentionAllAfterAnnounce({ ok: true, action: "announce_forward", via: "sendMedia" }) ===
    true,
  "sendMedia ok → mention all",
);
assert(
  shouldMentionAllAfterAnnounce({ ok: true, action: "announce_forward", via: "sendText" }) ===
    true,
  "sendText ok → mention all",
);
assert(
  shouldMentionAllAfterAnnounce({ ok: false, action: "announce_forward", error: "empty" }) ===
    false,
  "forward vazio → sem mention all",
);
assert(
  shouldMentionAllAfterAnnounce({ skipped: "duplicate", action: "announce_forward" }) === false,
  "duplicate → sem mention all",
);

// WAHA payload mentions:["all"]
const mentionBody = buildSendTextBody({
  session: "default",
  chatId: RESIDENTS,
  text: ANNOUNCE_MENTION_ALL_TEXT,
  mentions: ["all"],
});
assert(mentionBody.mentions?.[0] === "all", "sendText body inclui mentions:all");
assert(
  /atenção|moradores/i.test(mentionBody.text),
  "texto do follow-up em português",
);
assert(
  !("mentions" in buildSendTextBody({ session: "default", chatId: RESIDENTS, text: "oi" })),
  "sendText sem mentions não inclui o campo",
);

// @all / @todos não dispara RAG (bot na lista expandida)
assert(isEveryoneMention({ body: "@all leiam", mentionIds: [] }) === true, "@all no body");
assert(isEveryoneMention({ body: "Oi @todos", mentionIds: [] }) === true, "@todos no body");
assert(
  isEveryoneMention({ body: "aviso", mentionIds: ["all"] }) === true,
  "mentions literal all",
);
assert(
  isEveryoneMention({ body: "oi bot", mentionIds: [meId] }) === false,
  "menção só ao bot ≠ everyone",
);

assert(
  isAddressedToBot({
    fromMe: false,
    isGroup: true,
    body: "@all leiam o aviso",
    mentionIds: [meId, "5585111111111@c.us"],
    botPhone: bot,
    meId,
  }) === false,
  "@all com bot na lista → não é RAG",
);
assert(
  isAddressedToBot({
    fromMe: false,
    isGroup: true,
    body: `@all @${bot} horário da piscina?`,
    mentionIds: [meId, "all"],
    botPhone: bot,
    meId,
  }) === true,
  "@all + @telefone do bot → RAG (explícito)",
);
assert(
  isAddressedToBot({
    fromMe: true,
    isGroup: true,
    body: ANNOUNCE_MENTION_ALL_TEXT,
    mentionIds: ["all"],
    botPhone: bot,
    meId,
  }) === false,
  "follow-up fromMe → não é RAG",
);

// Echo forward / @all no grupão → não RAG; reply ao aviso → não RAG
assert(
  detectIsForwarded({ isForwarded: true }) === true,
  "isForwarded top-level",
);
assert(
  detectIsForwarded({
    _data: { message: { extendedTextMessage: { contextInfo: { forwardingScore: 1 } } } },
  }) === true,
  "forwardingScore no contextInfo",
);
assert(
  isAnnounceBotOutbound(
    { fromMe: true, isForwarded: true, body: "qualquer aviso" },
    ANNOUNCE_MENTION_ALL_TEXT,
  ) === true,
  "forward fromMe → announce outbound",
);
assert(
  isAnnounceBotOutbound(
    { fromMe: true, isForwarded: false, body: ANNOUNCE_MENTION_ALL_TEXT, mentionIds: ["all"] },
    ANNOUNCE_MENTION_ALL_TEXT,
  ) === true,
  "mention-all follow-up → announce outbound",
);
assert(
  isAnnounceBotOutbound(
    { fromMe: true, isForwarded: false, body: "Resposta RAG", mentionIds: [] },
    ANNOUNCE_MENTION_ALL_TEXT,
  ) === false,
  "outra msg fromMe (RAG) ≠ announce outbound",
);
assert(
  shouldSkipAnnounceRelatedRag({
    msg: { fromMe: false, body: "e esse aviso?" },
    replyToIsAnnounceOutbound: true,
    mentionAllText: ANNOUNCE_MENTION_ALL_TEXT,
  }) === true,
  "reply ao aviso → skip RAG",
);
assert(
  shouldSkipAnnounceRelatedRag({
    msg: { fromMe: false, body: `@${bot} horário?`, mentionIds: [meId] },
    replyToIsAnnounceOutbound: false,
    mentionAllText: ANNOUNCE_MENTION_ALL_TEXT,
  }) === false,
  "menção nova (sem reply ao aviso) → RAG ok",
);

const fullId = `true_${RESIDENTS}_AAAAOUTBOUND`;
assert(wahaStanzaKey(fullId) === "AAAAOUTBOUND", "stanza de id completo");
assert(wahaMessageIdsMatch(fullId, "AAAAOUTBOUND") === true, "replyTo stanza casa com outbound");
assert(extractWahaMessageId({ id: fullId }) === fullId, "extract id direto");
assert(
  extractWahaMessageId({ key: { id: "BBBB" } }) === "BBBB",
  "extract id em key",
);

// chatId: from=@g.us (clássico) OU from=remetente + to/id=@g.us (engines)
assert(
  resolveChatId({ from: ANNOUNCE, participant: "5585111111111@c.us" }) === ANNOUNCE,
  "resolveChatId from=@g.us",
);
assert(
  resolveChatId({
    from: "5585111111111@c.us",
    to: ANNOUNCE,
    id: `false_${ANNOUNCE}_MSG1`,
  }) === ANNOUNCE,
  "resolveChatId to=@g.us quando from é pessoa",
);
assert(
  resolveChatId({
    from: "5585111111111@lid",
    id: `false_${ANNOUNCE}_MSG2`,
  }) === ANNOUNCE,
  "resolveChatId via message id",
);
assert(
  resolveChatId({
    from: "5585111111111@c.us",
    _data: { key: { remoteJid: ANNOUNCE } },
  }) === ANNOUNCE,
  "resolveChatId via remoteJid",
);
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: false,
    chatId: resolveChatId({
      from: "5585999990000@c.us",
      to: ANNOUNCE,
      id: `false_${ANNOUNCE}_X`,
    }),
    announceGroupId: ANNOUNCE,
  }) === true,
  "announce gate com chatId resolvido de to=",
);

// Claim-before-success: falha empty deve permitir retry (simula release)
const failThenRetry = { claimed: true };
function simulateAnnounceClaimCycle(ok) {
  if (!failThenRetry.claimed) return "duplicate";
  if (!ok) {
    failThenRetry.claimed = false; // releaseInboundClaim
    return "empty";
  }
  return "ok";
}
assert(simulateAnnounceClaimCycle(false) === "empty", "1ª tentativa empty");
assert(failThenRetry.claimed === false, "claim liberado após empty");
failThenRetry.claimed = true;
assert(simulateAnnounceClaimCycle(true) === "ok", "retry após release → ok");

console.log("waha handler.selftest: ok");
