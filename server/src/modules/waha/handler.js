import { env } from "../../env.js";
import { askCondo } from "../rag/ask.js";
import {
  claimInboundMessage,
  isAnnounceOutbound,
  releaseInboundClaim,
  rememberAnnounceOutbound,
} from "./claim.js";
import {
  ANNOUNCE_MENTION_ALL_TEXT,
  forwardMessage,
  isWahaConfigured,
  sendMediaFromUrl,
  sendMentionAll,
  sendText,
} from "./client.js";
import { appendGroupMessage } from "./chatStore.js";
import {
  announceClaimKey,
  extractWahaMessageId,
  isAddressedToBot,
  isAnnounceBotOutbound,
  isAnnounceGroup,
  isFantasy2Group,
  mentionMatchesBot,
  normalizeEvent,
  parseResumoCommand,
  shouldForwardAnnounce,
  shouldSkipAnnounceRelatedRag,
  stripBotAddressing,
} from "./detect.js";
import { resolveBotLid, resolveLidToPhone } from "./lids.js";
import { isAllowlisted, phonesMatch } from "./phones.js";
import { quotaPayload, releaseWahaAskSlot, reserveWahaAskSlot } from "./quota.js";
import { summarizeFantasy2Day } from "./summary.js";

/** Grava id retornado pelo WAHA (forward/send) como announce_outbound. */
function trackAnnounceSendResult(result) {
  const mid = extractWahaMessageId(result);
  if (mid) rememberAnnounceOutbound(mid);
  return mid;
}

/**
 * Após encaminhar com sucesso: no máx. 1 marcação por aviso (claim :mention).
 * @param {string} dest
 * @param {string} via
 * @param {string} announceKey
 */
async function afterAnnounceForwarded(dest, via, announceKey) {
  // announceKey = `announce:STANZA` → mention claim = `announce:STANZA:mention`
  const mentionKey = `${announceKey}:mention`;

  if (!claimInboundMessage(mentionKey, "announce_mention")) {
    console.info("[waha] announce mention skip", {
      reason: "duplicate",
      key: mentionKey,
    });
    return {
      ok: true,
      action: "announce_forward",
      via,
      mentionedAll: false,
      skipped: "mention_duplicate",
    };
  }

  try {
    const sent = await sendMentionAll({ chatId: dest });
    trackAnnounceSendResult(sent);
    console.info("[waha] announce mention sent", { dest, via, key: mentionKey });
    return { ok: true, action: "announce_forward", via, mentionedAll: true };
  } catch (err) {
    releaseInboundClaim(mentionKey);
    console.warn("[waha] mention all após announce falhou:", err.message);
    return {
      ok: true,
      action: "announce_forward",
      via,
      mentionedAll: false,
      mentionError: err.message,
    };
  }
}

/**
 * Encaminha post do grupo de avisos → grupo de moradores, depois @all.
 * Claim por chave estável (stanza) → no máx. 1 forward + 1 mention por aviso,
 * mesmo com message/message.any, reentregas e ids com/sem participant.
 * @param {ReturnType<typeof normalizeEvent>} msg
 * @param {string} eventName
 */
async function forwardAnnounceToResidents(msg, eventName) {
  if (!shouldForwardAnnounce({ eventName, fromMe: msg.fromMe, chatId: msg.chatId })) {
    const reason = msg.fromMe
      ? "fromMe"
      : eventName === "message.any"
        ? "message.any_no_forward"
        : "announce_gate";
    console.info("[waha] announce skip", {
      reason,
      eventName,
      fromMe: msg.fromMe,
      chatId: msg.chatId,
      messageId: msg.id,
    });
    return { skipped: reason, action: "announce_forward" };
  }

  const dest = String(env.WAHA_GROUP_ID || "").trim();
  if (!dest) {
    console.info("[waha] announce skip", { reason: "no_dest", chatId: msg.chatId });
    return { skipped: "no_dest", action: "announce_forward" };
  }

  const claimKey = announceClaimKey(msg.id);
  if (!claimKey || !claimInboundMessage(claimKey, "announce_forward")) {
    console.info("[waha] announce skip", {
      reason: "duplicate",
      chatId: msg.chatId,
      messageId: msg.id,
      claimKey: claimKey || null,
    });
    return { skipped: "duplicate", action: "announce_forward" };
  }

  try {
    const fwd = await forwardMessage({ chatId: dest, messageId: msg.id });
    trackAnnounceSendResult(fwd);
    console.info("[waha] announce forwarded", {
      via: "forward",
      chatId: msg.chatId,
      dest,
      claimKey,
    });
    return afterAnnounceForwarded(dest, "forward", claimKey);
  } catch (fwdErr) {
    console.warn("[waha] forwardMessage falhou, tentando fallback:", fwdErr.message);
  }

  try {
    const media = msg.raw?.media;
    const hasMediaUrl = Boolean(media?.url) || msg.hasMedia;
    if (hasMediaUrl && media?.url) {
      const sent = await sendMediaFromUrl({
        chatId: dest,
        media,
        caption: msg.body || "",
      });
      trackAnnounceSendResult(sent);
      console.info("[waha] announce forwarded", {
        via: "sendMedia",
        chatId: msg.chatId,
        dest,
        claimKey,
      });
      return afterAnnounceForwarded(dest, "sendMedia", claimKey);
    }

    const text = msg.body?.trim()
      ? msg.body
      : msg.hasMedia
        ? "(Aviso com mídia — não foi possível reenviar o arquivo automaticamente.)"
        : "";
    if (!text) {
      releaseInboundClaim(claimKey);
      console.warn("[waha] announce fallback empty — claim liberado", {
        chatId: msg.chatId,
        claimKey,
      });
      return { ok: false, action: "announce_forward", error: "empty" };
    }
    const sent = await sendText({ chatId: dest, text });
    trackAnnounceSendResult(sent);
    console.info("[waha] announce forwarded", {
      via: "sendText",
      chatId: msg.chatId,
      dest,
      claimKey,
    });
    return afterAnnounceForwarded(dest, "sendText", claimKey);
  } catch (err) {
    releaseInboundClaim(claimKey);
    console.error("[waha] announce fallback falhou (claim liberado):", err.message);
    return { ok: false, action: "announce_forward", error: err.message };
  }
}

/**
 * Grupo: menção pode vir só como @lid (WhatsApp LID addressing).
 * Completa botLid via API/env e, se preciso, resolve cada @lid → telefone.
 */
async function isAddressedToBotResolved(msg) {
  if (isAddressedToBot(msg)) return true;
  if (!msg.isGroup || msg.fromMe) return false;

  const botLid = msg.botLid || (await resolveBotLid());
  if (botLid) {
    const withLid = { ...msg, botLid };
    if (isAddressedToBot(withLid)) return true;
  }

  for (const mid of msg.mentionIds || []) {
    if (!String(mid).endsWith("@lid")) continue;
    if (mentionMatchesBot(mid, msg.botPhone, msg.meId, botLid)) return true;
    const pn = await resolveLidToPhone(mid);
    if (pn && msg.botPhone && phonesMatch(pn, msg.botPhone)) return true;
  }

  return false;
}

/**
 * Processa um evento WAHA (message / message.any).
 *
 * Persistência do grupo: ambos os eventos (`message.any` inclui fromMe).
 * Respostas (RAG / resumo): claim atômico por message id + cota UNIQUE(message_id).
 * O WAHA com `message`+`message.any` entrega o mesmo inbound 2×; sem dedupe
 * o bot respondia duas vezes e cobrava 2 cotas ("Restam 3" depois "Restam 4").
 *
 * @param {object} event
 */
export async function handleWahaEvent(event) {
  if (!isWahaConfigured()) return { skipped: "disabled" };

  const name = String(event?.event || "");
  if (name !== "message" && name !== "message.any") {
    return { skipped: "event" };
  }

  // Sessão diferente da configurada — ignora.
  if (event.session && env.WAHA_SESSION && event.session !== env.WAHA_SESSION) {
    return { skipped: "session" };
  }

  const msg = normalizeEvent(event);
  if (!msg.id || !msg.chatId) return { skipped: "empty" };

  const storedGroup = isFantasy2Group(msg.chatId);

  // Persistência: só o grupo Fantasy 2 (todas as msgs, incl. fromMe) — ambos os eventos.
  if (storedGroup) {
    appendGroupMessage({
      id: msg.id,
      timestamp: msg.timestamp,
      chatId: msg.chatId,
      senderJid: msg.senderJid,
      senderPhone: msg.senderPhone,
      pushName: msg.pushName,
      body: msg.body,
      fromMe: msg.fromMe,
      hasMedia: msg.hasMedia,
      raw: { id: msg.id, from: msg.chatId, participant: msg.senderJid },
    });
  }

  // Avisos da comunidade → grupo de moradores (fora do fluxo RAG/menção).
  if (isAnnounceGroup(msg.chatId)) {
    return forwardAnnounceToResidents(msg, name);
  }

  // Echo do forward/@all no grupão: marca id p/ replies não caírem no RAG.
  if (
    storedGroup &&
    msg.fromMe &&
    isAnnounceBotOutbound(msg, ANNOUNCE_MENTION_ALL_TEXT)
  ) {
    rememberAnnounceOutbound(msg.id);
  }

  // Não responde às próprias mensagens.
  if (msg.fromMe) return { skipped: "fromMe", stored: storedGroup };

  // Replies (RAG/resumo) só no evento `message`.
  // `message.any` duplica todo inbound e continua necessário pra persistir fromMe;
  // claim por id abaixo ainda cobre retry do próprio `message`.
  if (name === "message.any") {
    return { skipped: "message.any_no_reply", stored: storedGroup };
  }

  // Comando resumo — Gustavo (allowlist), em qualquer chat.
  const resumoCmd = parseResumoCommand(msg.body, msg.botPhone);
  if (resumoCmd) {
    if (!isAllowlisted(msg.senderPhone, env.WAHA_SUMMARY_ALLOWLIST)) {
      // Silêncio pra não vazar o comando a quem não pode usar.
      return { skipped: "resumo_denied" };
    }
    if (!claimInboundMessage(msg.id, "resumo")) {
      return { skipped: "duplicate" };
    }
    try {
      const summary = await summarizeFantasy2Day({
        day: resumoCmd.day,
        includeSummarized: resumoCmd.includeSummarized,
      });
      await sendText({
        chatId: msg.chatId,
        text: summary.text,
        replyTo: msg.id,
      });
      return {
        ok: true,
        action: "resumo",
        marked: summary.marked,
        includeSummarized: summary.includeSummarized,
      };
    } catch (err) {
      await sendText({
        chatId: msg.chatId,
        text: err.message || "Não consegui gerar o resumo agora.",
        replyTo: msg.id,
      }).catch(() => {});
      return { ok: false, action: "resumo", error: err.message };
    }
  }

  // Perguntas RAG: no grupo Fantasy 2 (com menção/reply) ou DM ao bot.
  const inFantasyGroup = storedGroup;
  const isDm = !msg.isGroup;
  if (!inFantasyGroup && !isDm) {
    console.info("[waha] skip other_chat", {
      chatId: msg.chatId,
      configuredGroup: env.WAHA_GROUP_ID || null,
    });
    return { skipped: "other_chat" };
  }

  // Aviso encaminhado / @all / reply ao aviso → zero RAG (só forward + marcar todos).
  if (inFantasyGroup) {
    const replyToId = msg.replyTo?.id || "";
    const replyToIsAnnounceOutbound = Boolean(
      replyToId && isAnnounceOutbound(replyToId),
    );
    if (
      shouldSkipAnnounceRelatedRag({
        msg,
        replyToIsAnnounceOutbound,
        mentionAllText: ANNOUNCE_MENTION_ALL_TEXT,
      }) ||
      (msg.id && isAnnounceOutbound(msg.id))
    ) {
      console.info("[waha] skip announce_related", {
        chatId: msg.chatId,
        replyTo: replyToId || null,
      });
      return { skipped: "announce_related", stored: true };
    }
  }

  const addressed = isDm ? true : await isAddressedToBotResolved(msg);
  if (inFantasyGroup && !addressed) {
    console.info("[waha] skip not_addressed", {
      chatId: msg.chatId,
      mentionIds: msg.mentionIds,
      hasReply: Boolean(msg.replyTo),
      botPhone: msg.botPhone || null,
      meId: msg.meId || null,
      botLid: msg.botLid || null,
    });
    return { skipped: "not_addressed" };
  }

  const question = stripBotAddressing(msg.body, msg.botPhone);
  if (!question || question.length < 3) {
    if (isDm || addressed) {
      if (!claimInboundMessage(msg.id, "short")) {
        return { skipped: "duplicate" };
      }
      await sendText({
        chatId: msg.chatId,
        text: "Me chama com uma pergunta (menciona o bot no grupo, ex.: @Bot horário da academia?).",
        replyTo: msg.id,
      }).catch(() => {});
    }
    return { skipped: "short" };
  }

  // Claim antes da cota/ask — message e message.any competem; só o 1º segue.
  if (!claimInboundMessage(msg.id, "ask")) {
    return { skipped: "duplicate" };
  }

  const phone = msg.senderPhone || "unknown";
  let reservedId = null;
  try {
    const reserved = reserveWahaAskSlot(phone, msg.id);
    if (reserved.duplicate) {
      return { skipped: "duplicate_quota" };
    }
    reservedId = reserved.id;

    const result = await askCondo(question);
    const quota = quotaPayload(reserved.quota);
    let text = result.answer;
    if (quota.remaining === 0) {
      text += `\n\n_(Limite de ${quota.limit} perguntas / 24h atingido.)_`;
    } else {
      text += `\n\n_(Restam ${quota.remaining} de ${quota.limit} perguntas nas próximas 24h.)_`;
    }

    await sendText({
      chatId: msg.chatId,
      text,
      replyTo: msg.id,
    });
    return { ok: true, action: "ask", remaining: quota.remaining };
  } catch (err) {
    if (reservedId) releaseWahaAskSlot(reservedId);
    const text = err.message || "Não consegui responder agora.";
    await sendText({
      chatId: msg.chatId,
      text,
      replyTo: msg.id,
    }).catch(() => {});
    return { ok: false, action: "ask", error: err.message, status: err.status };
  }
}
