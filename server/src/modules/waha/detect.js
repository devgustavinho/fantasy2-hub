import { env } from "../../env.js";
import { dayKey } from "./chatStore.js";
import {
  isBannedGroupSendText,
  LEGACY_MENTION_FOLLOWUP_TEXT,
} from "./outbound.js";
import { digitsOnly, phoneFromJid, phonesMatch } from "./phones.js";

/**
 * Normaliza o envelope WAHA (message / message.any) num formato interno.
 * @param {object} event
 */
export function normalizeEvent(event) {
  const payload = event?.payload || {};
  const chatId = String(payload.from || "");
  const isGroup = chatId.endsWith("@g.us");
  const senderJid = isGroup
    ? String(payload.participant || payload.author || "")
    : chatId;
  const meId = event?.me?.id ? String(event.me.id) : "";
  // WAHA/GOWS pode expor o LID do próprio bot em me.lid (issue #1015).
  const meLid = event?.me?.lid
    ? String(event.me.lid)
    : event?.me?.Lid
      ? String(event.me.Lid)
      : "";
  const botPhone = digitsOnly(env.WAHA_BOT_PHONE) || phoneFromJid(meId);
  const botLidEnvRaw = String(env.WAHA_BOT_LID || "").trim();
  const botLidFromEnv = botLidEnvRaw
    ? botLidEnvRaw.includes("@")
      ? botLidEnvRaw
      : `${digitsOnly(botLidEnvRaw)}@lid`
    : "";
  const botLid = botLidFromEnv || meLid;

  return {
    eventName: String(event?.event || ""),
    session: String(event?.session || ""),
    id: String(payload.id || ""),
    timestamp: Number(payload.timestamp || 0),
    chatId,
    isGroup,
    fromMe: Boolean(payload.fromMe),
    body: typeof payload.body === "string" ? payload.body : "",
    hasMedia: Boolean(payload.hasMedia),
    isForwarded: detectIsForwarded(payload),
    source: String(payload.source || ""),
    pushName: payload._data?.notifyName || payload._data?.pushName || payload.notifyName || null,
    senderJid,
    senderPhone: phoneFromJid(senderJid) || phoneFromJid(chatId),
    botPhone,
    meId,
    meLid,
    botLid,
    replyTo: extractReplyTo(payload),
    mentionIds: extractMentionIds(payload),
    raw: payload,
  };
}

/** Encaminhada / com forwardingScore (WAHA engines variam o campo). */
export function detectIsForwarded(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.isForwarded === true) return true;
  const data = payload._data || {};
  if (data.isForwarded === true) return true;
  if (Number(data.forwardingScore || 0) > 0) return true;
  const ctx =
    data.ContextInfo ||
    data.contextInfo ||
    data.message?.extendedTextMessage?.contextInfo ||
    data.message?.imageMessage?.contextInfo ||
    data.message?.documentMessage?.contextInfo ||
    data.message?.videoMessage?.contextInfo ||
    null;
  if (ctx?.isForwarded === true) return true;
  if (Number(ctx?.forwardingScore || 0) > 0) return true;
  return false;
}

/**
 * Id de mensagem na resposta WAHA (sendText / forward / sendMedia).
 * Engines diferem — tenta campos comuns.
 * @param {unknown} result
 */
export function extractWahaMessageId(result) {
  if (!result || typeof result !== "object") return "";
  const r = /** @type {Record<string, unknown>} */ (result);
  const direct = r.id || r.messageId || r.message_id;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const key = r.key;
  if (key && typeof key === "object") {
    const kid = /** @type {Record<string, unknown>} */ (key).id;
    if (typeof kid === "string" && kid.trim()) return kid.trim();
  }
  const nested = r.message;
  if (nested && typeof nested === "object") {
    const mid = /** @type {Record<string, unknown>} */ (nested).id;
    if (typeof mid === "string" && mid.trim()) return mid.trim();
  }
  return "";
}

/** Stanza WAHA: `true_chat_STANZA` → `STANZA`; id curto (replyTo) permanece. */
export function wahaStanzaKey(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return "";
  if (id.startsWith("true_") || id.startsWith("false_")) {
    const parts = id.split("_");
    return parts.length >= 3 ? parts.slice(2).join("_") : id;
  }
  return id;
}

/**
 * Chave estável p/ dedupe do encaminhamento: ignora sufixo de participant
 * (`false_g@g.us_STANZA` vs `false_g@g.us_STANZA_5585@lid`).
 * @param {string} messageId
 */
export function announceClaimKey(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return "";
  const m = id.match(
    /^(?:true|false)_[^_\s]+@(?:g\.us|newsletter)_([A-Za-z0-9]+)/i,
  );
  if (m) return `announce:${m[1]}`;
  const stanza = wahaStanzaKey(id);
  const core = String(stanza).split("_")[0] || stanza || id;
  return `announce:${core}`;
}

/**
 * Compara ids WAHA completos ou stanza do replyTo.
 * @param {string} a
 * @param {string} b
 */
export function wahaMessageIdsMatch(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.endsWith(`_${right}`) || right.endsWith(`_${left}`)) return true;
  const ka = wahaStanzaKey(left);
  const kb = wahaStanzaKey(right);
  if (ka && kb && ka === kb) return true;
  return announceClaimKey(left) === announceClaimKey(right);
}

function extractReplyTo(payload) {
  if (payload.replyTo) {
    return {
      id: String(payload.replyTo.id || payload.replyTo || ""),
      participant: payload.replyTo.participant || null,
      body: payload.replyTo.body || null,
      fromMe:
        payload.replyTo.fromMe === true ||
        String(payload.replyTo.id || "").startsWith("true_"),
    };
  }

  const data = payload._data || {};
  const ctx =
    data.ContextInfo ||
    data.contextInfo ||
    data.message?.extendedTextMessage?.contextInfo ||
    data.quotedMsg ||
    null;

  if (!ctx && !data.quotedStanzaID && !data.QuotedMsgId) return null;

  const stanzaId =
    ctx?.stanzaId ||
    ctx?.stanzaID ||
    data.quotedStanzaID ||
    data.QuotedMsgId ||
    null;
  const participant = ctx?.participant || data.quotedParticipant || null;
  const fromMe =
    Boolean(ctx?.fromMe) ||
    (participant && phonesMatch(participant, env.WAHA_BOT_PHONE));

  if (!stanzaId && !participant) return null;
  return {
    id: stanzaId ? String(stanzaId) : "",
    participant: participant ? String(participant) : null,
    body: ctx?.quotedMessage?.conversation || null,
    fromMe,
  };
}

/**
 * Coleta JIDs mencionados no payload WAHA (mentionedIds / mentions / @lid / contextInfo).
 * Não usa o texto da mensagem — só campos estruturados do envelope.
 * Cobre NOWEB (camelCase) e GOWS (PascalCase / Info.Message).
 */
export function extractMentionIds(payload) {
  const out = new Set();
  const data = payload._data || {};
  const extCtx =
    data.message?.extendedTextMessage?.contextInfo ||
    data.Message?.extendedTextMessage?.contextInfo ||
    data.Message?.ExtendedTextMessage?.ContextInfo ||
    data.Info?.Message?.extendedTextMessage?.contextInfo ||
    data.Info?.Message?.ExtendedTextMessage?.ContextInfo ||
    null;
  const lists = [
    payload.mentionIds,
    payload.mentionedIds,
    payload.mentionedJids,
    payload.mentions,
    data.mentionedJidList,
    data.mentionedJid,
    data.MentionedJid,
    data.mentions,
    data.ContextInfo?.mentionedJid,
    data.ContextInfo?.MentionedJid,
    data.contextInfo?.mentionedJid,
    data.contextInfo?.MentionedJid,
    extCtx?.mentionedJid,
    extCtx?.mentionedJidList,
    extCtx?.MentionedJid,
    extCtx?.MentionedJidList,
  ];
  for (const list of lists) {
    if (!list) continue;
    const arr = Array.isArray(list) ? list : [list];
    for (const item of arr) {
      const jid =
        typeof item === "string"
          ? item
          : item?.id || item?._serialized || item?.jid || item?.user || item?.JID || item?.Lid;
      if (jid) out.add(String(jid));
    }
  }
  return [...out];
}

/**
 * True se o JID mencionado (telefone @c.us / @lid / etc.) é a identidade do bot.
 * @param {string} mentionJid
 * @param {string} botPhone
 * @param {string} meId
 * @param {string} [botLid] LID conhecido do bot (`…@lid`)
 */
export function mentionMatchesBot(mentionJid, botPhone, meId, botLid = "") {
  if (!mentionJid) return false;
  const mid = String(mentionJid);
  const midBase = mid.split("@")[0]?.split(":")[0] || "";

  if (meId) {
    const me = String(meId);
    if (mid === me) return true;
    const meBase = me.split("@")[0]?.split(":")[0] || "";
    if (midBase && meBase && midBase === meBase) return true;
    if (phonesMatch(mid, me) || phoneFromJid(mid) === phoneFromJid(me)) return true;
  }

  if (botLid) {
    const lid = String(botLid);
    if (mid === lid) return true;
    const lidBase = lid.split("@")[0]?.split(":")[0] || "";
    if (midBase && lidBase && midBase === lidBase) return true;
  }

  if (botPhone) {
    // Menção @lid NÃO casa com telefone por dígitos — LIDs não são E.164.
    if (mid.endsWith("@lid")) return false;
    if (phonesMatch(mid, botPhone) || phoneFromJid(mid) === digitsOnly(botPhone)) {
      return true;
    }
  }

  return false;
}

/**
 * @telefone / @últimos-dígitos no body — menção explícita quando o payload
 * não traz mentionedIds (engines incompletos). Não casa a palavra "bot".
 */
export function bodyMentionsBotPhone(body, botPhone, botLid = "") {
  const text = String(body || "");
  const dig = digitsOnly(botPhone);
  if (dig) {
    if (new RegExp(`@${dig}\\b`, "i").test(text)) return true;
    if (dig.length >= 8 && new RegExp(`@${dig.slice(-8)}\\b`, "i").test(text)) return true;
    if (dig.length >= 9 && new RegExp(`@${dig.slice(-9)}\\b`, "i").test(text)) return true;
  }
  const lidDig = digitsOnly(botLid) || (String(botLid).includes("@lid") ? phoneFromJid(botLid) : "");
  if (lidDig && new RegExp(`@${lidDig}\\b`, "i").test(text)) return true;
  return false;
}

/**
 * Remove prefixos de menção do texto pra obter a pergunta (após já ter
 * confirmado endereço via payload). Limpa @telefone e vestígios de @bot no body.
 */
export function stripBotAddressing(body, botPhone) {
  let text = String(body || "");
  const dig = digitsOnly(botPhone);
  if (dig) {
    // @5585… ou @85… (últimos dígitos comuns no WhatsApp)
    text = text.replace(new RegExp(`@${dig}\\b`, "gi"), " ");
    if (dig.length >= 8) {
      text = text.replace(new RegExp(`@${dig.slice(-8)}\\b`, "gi"), " ");
      text = text.replace(new RegExp(`@${dig.slice(-9)}\\b`, "gi"), " ");
    }
  }
  text = text.replace(/@\d{6,}\b/g, " ");
  text = text.replace(/\b@?bot\b/gi, " ");
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Interpreta o comando `resumo` (allowlist).
 * - `resumo` → só msgs ainda não incluídas num resumo anterior
 * - `resumo completo` / `de tudo` / `desde o início` / data explícita / `ontem`
 *   → inclui também as já marcadas (histórico pedido de forma explícita)
 *
 * Não casa frases ambíguas tipo "resumo do regulamento" (cai no RAG).
 *
 * @returns {null | { includeSummarized: boolean, day?: string }}
 */
export function parseResumoCommand(body, botPhone) {
  // stripBotAddressing pode deixar "@" solto quando casa só "bot" em "@bot".
  const cleaned = stripBotAddressing(body, botPhone)
    .toLowerCase()
    .replace(/@+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned.startsWith("resumo")) return null;

  const rest = cleaned.slice("resumo".length).trim();
  if (!rest) {
    return { includeSummarized: false };
  }

  // Data explícita YYYY-MM-DD → histórico pedido (inclui já marcadas daquele dia).
  const iso = rest.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) {
    return { includeSummarized: true, day: iso[1] };
  }

  if (/(^|\s)ontem\b/.test(rest)) {
    return { includeSummarized: true, day: offsetDayKey(-1) };
  }

  // Pedido explícito de histórico completo do dia atual.
  if (
    /^(de\s+)?tudo\b/.test(rest) ||
    /^(de\s+)?todas\b/.test(rest) ||
    /^completo\b/.test(rest) ||
    /^completa\b/.test(rest) ||
    /^integral\b/.test(rest) ||
    /^desde\s+o\s+in[ií]cio\b/.test(rest) ||
    /^do\s+dia\s*$/.test(rest)
  ) {
    return { includeSummarized: true };
  }

  return null;
}

export function isResumoCommand(body, botPhone) {
  return parseResumoCommand(body, botPhone) != null;
}

/** Dia civil Fortaleza com offset em dias (0 = hoje). */
function offsetDayKey(offsetDays) {
  const today = dayKey();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Menção coletiva (@all / @todos / mentions:["all"]).
 * Não deve disparar RAG só porque o bot entrou na expansão da lista.
 */
export function isEveryoneMention(msg) {
  const ids = msg?.mentionIds || [];
  for (const mid of ids) {
    if (String(mid).trim().toLowerCase() === "all") return true;
  }
  const body = String(msg?.body || "");
  return /(^|[\s\u00a0])@(?:all|todos|everyone|everybody)\b/i.test(body);
}

/**
 * No grupo: só responde se houver menção explícita no payload WAHA
 * (mentionedIds / mentions / @lid) — incluindo LID do bot —, @telefone/@lid
 * no body, ou reply a uma mensagem do bot.
 * NÃO dispara por substring "bot" / "@bot" no texto sem marcar o contato.
 * NÃO dispara por @all/@todos (bot incluso na expansão) — só reply/@telefone.
 * Em DM: qualquer mensagem (não fromMe) conta.
 */
export function isAddressedToBot(msg) {
  if (msg.fromMe) return false;
  if (!msg.isGroup) return true;

  const bot = msg.botPhone;
  const botLid = msg.botLid || msg.meLid || "";

  if (msg.replyTo?.fromMe) return true;
  if (
    msg.replyTo?.participant &&
    mentionMatchesBot(msg.replyTo.participant, bot, msg.meId, botLid)
  ) {
    return true;
  }

  if (bodyMentionsBotPhone(msg.body, bot, botLid)) return true;

  // @all inclui o bot na lista — não é pergunta ao bot.
  if (isEveryoneMention(msg)) return false;

  for (const mid of msg.mentionIds || []) {
    if (mentionMatchesBot(mid, bot, msg.meId, botLid)) return true;
  }

  return false;
}

export function isFantasy2Group(chatId) {
  const configured = String(env.WAHA_GROUP_ID || "").trim();
  if (!configured) return false;
  return String(chatId) === configured || String(chatId).startsWith(configured.split("@")[0]);
}

/**
 * O bot pode *responder* neste chat? Grupo geral de moradores = não
 * (só recebe forward do announce; RAG/resumo/saudação só em DM).
 * @param {string} chatId
 * @param {string} [residentsGroupId]
 */
export function mayReplyInChat(chatId, residentsGroupId = env.WAHA_GROUP_ID) {
  const configured = String(residentsGroupId || "").trim();
  if (!configured) return true;
  const id = String(chatId || "");
  if (id === configured || id.startsWith(configured.split("@")[0])) return false;
  return true;
}

/** Grupo de avisos da comunidade (`WAHA_ANNOUNCE_GROUP_ID`). Feature off se env vazia. */
export function isAnnounceGroup(chatId) {
  const configured = String(env.WAHA_ANNOUNCE_GROUP_ID || "").trim();
  if (!configured) return false;
  return String(chatId) === configured || String(chatId).startsWith(configured.split("@")[0]);
}

/** Tipos de post real que podem ser encaminhados (ALLOWLIST). */
export const ANNOUNCE_FORWARD_ALLOWED_TYPES = Object.freeze([
  "conversation",
  "extendedTextMessage",
  "imageMessage",
  "videoMessage",
  "documentMessage",
  "documentWithCaptionMessage",
  "audioMessage",
  "pttMessage",
]);

/** Chaves de metadado / envelope que não contam como conteúdo. */
const ANNOUNCE_MESSAGE_META_KEYS = new Set([
  "messageContextInfo",
  "senderKeyDistributionMessage",
  "deviceSentMessage",
  "messageStubParameters",
  "messageStubType",
]);

/**
 * Tipos presentes em `_data.message` / `message` do payload WAHA.
 * @param {object} payload
 * @returns {string[]}
 */
export function extractWahaInnerMessageTypes(payload) {
  if (!payload || typeof payload !== "object") return [];
  const data = payload._data && typeof payload._data === "object" ? payload._data : {};
  const inner =
    (data.message && typeof data.message === "object" && data.message) ||
    (data.Message && typeof data.Message === "object" && data.Message) ||
    (payload.message && typeof payload.message === "object" && payload.message) ||
    null;
  if (!inner) return [];
  return Object.keys(inner).filter((k) => inner[k] != null);
}

function announceTextFromPayload(payload) {
  if (!payload || typeof payload !== "object") return "";
  if (typeof payload.body === "string" && payload.body.trim()) return payload.body.trim();
  const data = payload._data && typeof payload._data === "object" ? payload._data : {};
  const inner =
    (data.message && typeof data.message === "object" && data.message) ||
    (payload.message && typeof payload.message === "object" && payload.message) ||
    {};
  if (typeof inner.conversation === "string" && inner.conversation.trim()) {
    return inner.conversation.trim();
  }
  const ext = inner.extendedTextMessage;
  if (ext && typeof ext.text === "string" && ext.text.trim()) return ext.text.trim();
  for (const key of [
    "imageMessage",
    "videoMessage",
    "documentMessage",
    "documentWithCaptionMessage",
  ]) {
    const cap = inner[key]?.caption;
    if (typeof cap === "string" && cap.trim()) return cap.trim();
  }
  return "";
}

function announceHasMedia(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.hasMedia === true) return true;
  if (payload.media?.url) return true;
  const types = extractWahaInnerMessageTypes(payload);
  return types.some((t) =>
    [
      "imageMessage",
      "videoMessage",
      "documentMessage",
      "documentWithCaptionMessage",
      "audioMessage",
      "pttMessage",
    ].includes(t),
  );
}

/**
 * Decide se um inbound do announce deve ser encaminhado (ALLOWLIST + conteúdo).
 * Não consome claim nem rate limit — pure.
 * @param {{ raw?: object, body?: string, hasMedia?: boolean } | object} msgOrPayload
 * @returns {{ ok: true, types: string[], allowed: string[] } | { ok: false, reason: string, types: string[] }}
 */
export function evaluateAnnounceForwardContent(msgOrPayload) {
  const payload =
    msgOrPayload && typeof msgOrPayload === "object" && msgOrPayload.raw
      ? msgOrPayload.raw
      : msgOrPayload && typeof msgOrPayload === "object"
        ? msgOrPayload
        : {};

  const types = extractWahaInnerMessageTypes(payload);
  const contentTypes = types.filter((t) => !ANNOUNCE_MESSAGE_META_KEYS.has(t));
  const allowed = contentTypes.filter((t) =>
    ANNOUNCE_FORWARD_ALLOWED_TYPES.includes(t),
  );
  const text = announceTextFromPayload({
    ...payload,
    body:
      typeof msgOrPayload?.body === "string"
        ? msgOrPayload.body
        : payload.body,
  });
  const hasMedia =
    msgOrPayload?.hasMedia === true || announceHasMedia(payload);

  if (contentTypes.length > 0 && allowed.length === 0) {
    return { ok: false, reason: "type_not_allowed", types: contentTypes };
  }

  if (!text && !hasMedia && allowed.length === 0) {
    return {
      ok: false,
      reason: contentTypes.length ? "no_content" : "empty_payload",
      types: contentTypes,
    };
  }

  // Tipo allowlisted de texto sem body/caption e sem mídia → vazio.
  const textOnly = allowed.every((t) =>
    t === "conversation" || t === "extendedTextMessage",
  );
  if (allowed.length > 0 && textOnly && !text && !hasMedia) {
    return { ok: false, reason: "no_content", types: contentTypes };
  }

  if (allowed.length > 0) {
    return { ok: true, types: contentTypes, allowed };
  }

  // Engine sem `_data.message` mas com body/mídia visível.
  if (text || hasMedia) {
    return { ok: true, types: contentTypes, allowed: ["inferred_content"] };
  }

  return { ok: false, reason: "no_content", types: contentTypes };
}

/**
 * Gate puro do encaminhamento announce → moradores.
 * Só `message` (não `message.any`), não fromMe, chat = announce configurado.
 * @param {{ eventName: string, fromMe: boolean, chatId: string, announceGroupId?: string }} args
 */
export function shouldForwardAnnounce({
  eventName,
  fromMe,
  chatId,
  announceGroupId = env.WAHA_ANNOUNCE_GROUP_ID,
}) {
  const configured = String(announceGroupId || "").trim();
  if (!configured) return false;
  const match =
    String(chatId) === configured ||
    String(chatId).startsWith(configured.split("@")[0]);
  if (!match) return false;
  if (fromMe) return false;
  if (String(eventName) !== "message") return false;
  return true;
}

/**
 * Echo no grupão do forward do bot (sem DB). Inclui follow-up legado do #78.
 * @param {{ fromMe?: boolean, isForwarded?: boolean, body?: string, mentionIds?: string[] }} msg
 */
export function isAnnounceBotOutbound(msg) {
  if (!msg?.fromMe) return false;
  if (msg.isForwarded) return true;
  if (isBannedGroupSendText(msg.body)) return true;
  if (String(msg.body || "").trim() === LEGACY_MENTION_FOLLOWUP_TEXT) return true;
  if ((msg.mentionIds || []).some((m) => String(m).trim().toLowerCase() === "all")) {
    return true;
  }
  return false;
}

/**
 * Inbound no grupão ligado ao fluxo announce: o próprio outbound ou reply nele.
 * Zero RAG/menção nesses casos.
 * @param {{ msg: object, replyToIsAnnounceOutbound?: boolean }} args
 */
export function shouldSkipAnnounceRelatedRag({
  msg,
  replyToIsAnnounceOutbound = false,
}) {
  if (replyToIsAnnounceOutbound) return true;
  if (isAnnounceBotOutbound(msg)) return true;
  return false;
}
