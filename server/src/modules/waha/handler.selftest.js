/**
 * Smoke (mínimo env, sem WAHA): node src/modules/waha/handler.selftest.js
 *
 * Garante: reply só em `message`; announce → forward só no chat certo,
 * sem fromMe / message.any; dedupe via claim simulado;
 * pós-forward monta menções com @ no texto (participantes);
 * claim key estável (stanza) evita triplicar; @all não é RAG.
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
  announceClaimKey,
  announceMentionClaimKey,
  detectIsForwarded,
  extractWahaMessageId,
  isAddressedToBot,
  isAnnounceBotOutbound,
  isEveryoneMention,
  shouldForwardAnnounce,
  shouldSkipAnnounceRelatedRag,
  wahaMessageIdsMatch,
  wahaStanzaKey,
} = await import("./detect.js");
const {
  ANNOUNCE_MENTION_ALL_TEXT,
  buildMentionAllContent,
  buildSendTextBody,
  participantToMention,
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

// Menções: participantes → @ no texto + mentions[]; sem lista → ["all"]
const built = buildMentionAllContent({
  text: ANNOUNCE_MENTION_ALL_TEXT,
  botPhone: bot,
  participants: [
    { id: "5585111111111@c.us", role: "participant" },
    { id: "123456789012345@lid", phoneNumber: "5585222222222", role: "admin" },
    { id: `${bot}@c.us`, role: "participant" }, // bot excluído
    { id: "5585333333333@c.us", role: "left" },
  ],
});
assert(built.via === "participants", "via participants");
assert(built.mentions.includes("5585111111111@c.us"), "mention jid telefone");
assert(built.mentions.includes("5585222222222@c.us"), "mention jid do phoneNumber");
assert(!built.mentions.some((j) => j.includes(bot)), "não menciona o bot");
assert(built.text.includes("@5585111111111"), "@ no texto");
assert(built.text.includes(ANNOUNCE_MENTION_ALL_TEXT.split("—")[0].trim()), "texto PT base");

const fallbackAll = buildMentionAllContent({
  text: ANNOUNCE_MENTION_ALL_TEXT,
  participants: [],
});
assert(fallbackAll.mentions[0] === "all", "sem participantes → mentions:all");
assert(
  participantToMention({ id: "5585444444444@c.us" })?.at === "@5585444444444",
  "participantToMention @c.us",
);

const mentionBody = buildSendTextBody({
  session: "default",
  chatId: RESIDENTS,
  text: built.text,
  mentions: built.mentions,
});
assert(mentionBody.mentions.length >= 2, "sendText body com lista de mentions");
assert(
  !("mentions" in buildSendTextBody({ session: "default", chatId: RESIDENTS, text: "oi" })),
  "sendText sem mentions não inclui o campo",
);

// Dedupe: ids variantes do mesmo aviso → mesma claim key
const midCore = `false_${ANNOUNCE}_HEXABC123`;
const midPart = `false_${ANNOUNCE}_HEXABC123_5585111111111@lid`;
assert(announceClaimKey(midCore) === announceClaimKey(midPart), "claim key estável");
assert(
  announceMentionClaimKey(midCore) === `${announceClaimKey(midCore)}:mention`,
  "mention key derivada",
);
const claimedKeys = new Set();
function claimOnce(key) {
  if (claimedKeys.has(key)) return false;
  claimedKeys.add(key);
  return true;
}
assert(claimOnce(announceClaimKey(midCore)) === true, "1º forward claim");
assert(claimOnce(announceClaimKey(midPart)) === false, "variante → sem 2º forward");
assert(claimOnce(announceMentionClaimKey(midCore)) === true, "1º mention");
assert(claimOnce(announceMentionClaimKey(midPart)) === false, "variante → sem 2º mention");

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

console.log("waha handler.selftest: ok");
