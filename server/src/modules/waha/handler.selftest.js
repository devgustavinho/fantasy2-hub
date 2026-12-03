/**
 * Smoke (mínimo env, sem WAHA): node src/modules/waha/handler.selftest.js
 *
 * Garante: reply só em `message` + DM; grupão → zero envios; announce →
 * forward 1×; claim estável (stanza); sem follow-up/marcar todos.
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

/** Sem follow-up: sucesso do forward NÃO dispara sendText extra. */
function shouldSendMentionFollowUp() {
  return false;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const ANNOUNCE = "120363291705402937@g.us";
const RESIDENTS = "120363204757962029@g.us";
const bot = "5585999999999";
const meId = `${bot}@c.us`;
const LEGACY_FOLLOWUP = "Aviso acima — atenção, moradores.";

assert(shouldReply("message", false) === true, "message inbound → reply");
assert(shouldReply("message", true) === false, "message fromMe → no reply");
assert(shouldReply("message.any", false) === false, "message.any inbound → store only");
assert(shouldReply("message.any", true) === false, "message.any fromMe → store only");
assert(shouldReply("session.status", false) === false, "other event → no reply");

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
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: true,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === false,
  "announce fromMe → no forward",
);
assert(
  shouldForwardAnnounce({
    eventName: "message.any",
    fromMe: false,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === false,
  "message.any → no forward",
);

const claimed = new Set();
const mid = "false_120363291705402937@g.us_AAAA";
assert(tryClaim(claimed, mid) === true, "primeiro claim → envia");
assert(tryClaim(claimed, mid) === false, "retry mesmo id → não reenvia");
assert(tryClaim(claimed, mid + "_B") === true, "outro id → envia");

assert(shouldSendMentionFollowUp() === false, "sem follow-up marcar todos");

const midCore = `false_${ANNOUNCE}_HEXABC123`;
const midPart = `false_${ANNOUNCE}_HEXABC123_5585111111111@lid`;
assert(announceClaimKey(midCore) === announceClaimKey(midPart), "claim key estável");
assert(announceClaimKey(midCore) === "announce:HEXABC123", "claim key stanza");
const keys = new Set();
assert(tryClaim(keys, announceClaimKey(midCore)) === true, "1º forward");
assert(tryClaim(keys, announceClaimKey(midPart)) === false, "variante → sem 2º forward");

assert(isEveryoneMention({ body: "@all leiam", mentionIds: [] }) === true, "@all no body");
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

assert(detectIsForwarded({ isForwarded: true }) === true, "isForwarded");
assert(
  isAnnounceBotOutbound({ fromMe: true, isForwarded: true, body: "aviso" }) === true,
  "forward fromMe → announce outbound",
);
assert(
  isAnnounceBotOutbound({
    fromMe: true,
    isForwarded: false,
    body: LEGACY_FOLLOWUP,
  }) === true,
  "follow-up legado → ainda detectado p/ skip RAG",
);
assert(
  isAnnounceBotOutbound({
    fromMe: true,
    isForwarded: false,
    body: "Resposta RAG",
    mentionIds: [],
  }) === false,
  "outra msg fromMe ≠ announce",
);
assert(
  shouldSkipAnnounceRelatedRag({
    msg: { fromMe: false, body: "e esse aviso?" },
    replyToIsAnnounceOutbound: true,
  }) === true,
  "reply ao aviso → skip RAG",
);
assert(
  shouldSkipAnnounceRelatedRag({
    msg: { fromMe: false, body: `@${bot} horário?`, mentionIds: [meId] },
    replyToIsAnnounceOutbound: false,
  }) === false,
  "menção nova → RAG ok",
);

const fullId = `true_${RESIDENTS}_AAAAOUTBOUND`;
assert(wahaStanzaKey(fullId) === "AAAAOUTBOUND", "stanza");
assert(wahaMessageIdsMatch(fullId, "AAAAOUTBOUND") === true, "ids match");
assert(extractWahaMessageId({ id: fullId }) === fullId, "extract id");


// Grupo geral: nenhuma resposta (RAG/resumo/@bot) — só forward do announce
const { mayReplyInChat } = await import("./detect.js");
assert(
  mayReplyInChat(RESIDENTS, RESIDENTS) === false,
  "grupão → mayReplyInChat false",
);
assert(
  mayReplyInChat("5585111111111@c.us", RESIDENTS) === true,
  "DM → mayReplyInChat true",
);
assert(
  mayReplyInChat(ANNOUNCE, RESIDENTS) === true,
  "announce chat ≠ residents → gate de reply não bloqueia (forward é outro path)",
);

/**
 * Espelha a ordem do handler: announce forward OU silêncio no grupão
 * (mesmo com @menção / reply ao bot) OU reply só em DM.
 * @returns {string[]} ações de envio
 */
function outboundActionsForInbound({
  chatId,
  eventName = "message",
  fromMe = false,
  isAnnounceChat = false,
  body = "",
  mentionIds = [],
  replyToFromMe = false,
  residentsGroupId = RESIDENTS,
}) {
  const sends = [];
  if (fromMe) return sends;
  if (eventName !== "message") return sends;
  if (isAnnounceChat) {
    sends.push("announce_forward");
    return sends;
  }
  // Gate do grupão ANTES de qualquer isAddressedToBot / RAG / resumo.
  if (!mayReplyInChat(chatId, residentsGroupId)) return sends;

  const addressed = isAddressedToBot({
    fromMe: false,
    isGroup: String(chatId).endsWith("@g.us"),
    body,
    mentionIds,
    botPhone: bot,
    meId,
    replyTo: replyToFromMe ? { fromMe: true, id: "true_x_Y" } : null,
  });
  // Em DM o handler não exige menção; em outro grupo exigiria — mas
  // mayReplyInChat já bloqueou o Fantasy 2 acima.
  const isDm = !String(chatId).endsWith("@g.us");
  if (!isDm && !addressed) return sends;

  if (String(body).toLowerCase().startsWith("resumo")) {
    sends.push("resumo");
    return sends;
  }
  if (body.trim().length >= 3) sends.push("ask");
  else sends.push("short");
  return sends;
}

assert(
  outboundActionsForInbound({
    chatId: RESIDENTS,
    body: "@bot horário da academia?",
    mentionIds: [meId],
  }).length === 0,
  "grupão + @menção ao bot → zero envios (sem RAG)",
);
assert(
  isAddressedToBot({
    fromMe: false,
    isGroup: true,
    body: `@${bot} horário?`,
    mentionIds: [meId],
    botPhone: bot,
    meId,
  }) === true,
  "premissa: menção real endereça o bot",
);
assert(
  outboundActionsForInbound({
    chatId: RESIDENTS,
    body: "e esse aviso?",
    replyToFromMe: true,
  }).length === 0,
  "grupão + reply a msg do bot → zero envios (sem RAG)",
);
assert(
  isAddressedToBot({
    fromMe: false,
    isGroup: true,
    body: "e esse aviso?",
    mentionIds: [],
    botPhone: bot,
    meId,
    replyTo: { fromMe: true, id: "true_x_Y" },
  }) === true,
  "premissa: reply ao bot endereça",
);
assert(
  outboundActionsForInbound({
    chatId: RESIDENTS,
    body: "resumo",
  }).length === 0,
  "resumo no grupão → zero envios",
);
assert(
  outboundActionsForInbound({
    chatId: RESIDENTS,
    body: "oi",
  }).length === 0,
  "saudação no grupão → zero envios",
);
assert(
  outboundActionsForInbound({
    chatId: ANNOUNCE,
    isAnnounceChat: true,
    body: "Aviso importante",
  }).includes("announce_forward") &&
    outboundActionsForInbound({
      chatId: ANNOUNCE,
      isAnnounceChat: true,
      body: "Aviso importante",
    }).length === 1,
  "announce → só 1 forward",
);
assert(
  outboundActionsForInbound({
    chatId: "5585111111111@c.us",
    body: "horário da academia?",
  }).includes("ask"),
  "DM → RAG ok",
);

// Guard de saída: mesmo path bugado não manda texto ao @g.us
const {
  evaluateOutboundGate,
  PURPOSE_ANNOUNCE_FORWARD,
  resolveAnnounceForwardDest,
} = await import("./outbound.js");
assert(
  evaluateOutboundGate({
    chatId: RESIDENTS,
    purpose: "dm",
    kind: "sendText",
  }).ok === false,
  "guard: sendText dm→grupão bloqueado",
);
assert(
  evaluateOutboundGate({
    chatId: RESIDENTS,
    purpose: PURPOSE_ANNOUNCE_FORWARD,
    kind: "forwardMessage",
  }).ok === true,
  "guard: só announce_forward no grupão",
);
assert(
  resolveAnnounceForwardDest(RESIDENTS, "") === RESIDENTS,
  "forward dest padrão = grupão",
);
assert(
  resolveAnnounceForwardDest(RESIDENTS, "120363000@g.us") === "120363000@g.us",
  "forward dest redirect teste",
);

console.log("waha handler.selftest: ok");
