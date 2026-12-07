import { env } from "../../env.js";
import { askCondo } from "../rag/ask.js";
import {
  claimInboundMessage,
  releaseInboundClaim,
  rememberAnnounceOutbound,
} from "./claim.js";
import {
  forwardMessage,
  isWahaConfigured,
  sendMediaFromUrl,
  sendText,
} from "./client.js";
import { appendGroupMessage } from "./chatStore.js";
import {
  announceClaimKey,
  evaluateAnnounceForwardContent,
  extractWahaMessageId,
  isAnnounceBotOutbound,
  isAnnounceGroup,
  isFantasy2Group,
  mayReplyInChat,
  normalizeEvent,
  parseResumoCommand,
  shouldForwardAnnounce,
  stripBotAddressing,
} from "./detect.js";
import { PURPOSE_ANNOUNCE_FORWARD, resolveAnnounceForwardDest } from "./outbound.js";
import { isAllowlisted } from "./phones.js";
import { quotaPayload, releaseWahaAskSlot, reserveWahaAskSlot } from "./quota.js";
import { summarizeFantasy2Day } from "./summary.js";

function isOutboundBlocked(err) {
  return err?.code === "WAHA_OUTBOUND_BLOCKED";
}

/** Grava id retornado pelo WAHA (forward/fallback) como announce_outbound. */
function trackAnnounceSendResult(result) {
  const mid = extractWahaMessageId(result);
  if (mid) rememberAnnounceOutbound(mid);
  return mid;
}

/**
 * Encaminha post do grupo de avisos → grupo de moradores (só isso).
 * Sem follow-up / marcar todos. Claim estável evita reenvio em retry.
 * @param {ReturnType<typeof normalizeEvent>} msg
 * @param {string} eventName
 */
async function forwardAnnounceToResidents(msg, eventName) {
  if (!shouldForwardAnnounce({ eventName, fromMe: msg.fromMe, chatId: msg.chatId })) {
    if (msg.fromMe) return { skipped: "fromMe", action: "announce_forward" };
    if (eventName === "message.any") {
      return { skipped: "message.any_no_forward", action: "announce_forward" };
    }
    return { skipped: "announce_gate", action: "announce_forward" };
  }

  const dest = resolveAnnounceForwardDest();
  if (!dest) {
    console.info("[waha] announce skip: destino vazio (WAHA_GROUP_ID / FORWARD_TO)");
    return { skipped: "no_dest", action: "announce_forward" };
  }

  // ALLOWLIST de tipos + conteúdo — ANTES do claim/rate limit.
  const content = evaluateAnnounceForwardContent(msg);
  if (!content.ok) {
    console.info("[waha] announce skip", {
      reason: content.reason,
      types: content.types || [],
      messageId: msg.id || null,
    });
    return {
      skipped: content.reason,
      action: "announce_forward",
      types: content.types || [],
    };
  }

  const claimKey = announceClaimKey(msg.id);
  if (!claimKey || !claimInboundMessage(claimKey, "announce_forward")) {
    console.info("[waha] announce skip", {
      reason: "duplicate",
      messageId: msg.id,
      claimKey: claimKey || null,
    });
    return { skipped: "duplicate", action: "announce_forward" };
  }

  const purpose = PURPOSE_ANNOUNCE_FORWARD;

  try {
    const fwd = await forwardMessage({ chatId: dest, messageId: msg.id, purpose });
    trackAnnounceSendResult(fwd);
    console.info("[waha] announce forwarded", { via: "forward", claimKey });
    return { ok: true, action: "announce_forward", via: "forward" };
  } catch (fwdErr) {
    if (isOutboundBlocked(fwdErr)) {
      // Kill switch / rate limit / guard: não tenta fallback (evita flood).
      releaseInboundClaim(claimKey);
      console.warn("[waha] announce blocked by outbound guard", {
        reason: fwdErr.reason,
        claimKey,
      });
      return {
        skipped: fwdErr.reason || "outbound_blocked",
        action: "announce_forward",
      };
    }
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
        purpose,
      });
      trackAnnounceSendResult(sent);
      console.info("[waha] announce forwarded", { via: "sendMedia", claimKey });
      return { ok: true, action: "announce_forward", via: "sendMedia" };
    }

    const text = msg.body?.trim()
      ? msg.body
      : msg.hasMedia
        ? "(Aviso com mídia — não foi possível reenviar o arquivo automaticamente.)"
        : "";
    if (!text) {
      releaseInboundClaim(claimKey);
      console.warn("[waha] announce fallback empty — claim liberado", { claimKey });
      return { ok: false, action: "announce_forward", error: "empty" };
    }
    const sent = await sendText({ chatId: dest, text, purpose });
    trackAnnounceSendResult(sent);
    console.info("[waha] announce forwarded", { via: "sendText", claimKey });
    return { ok: true, action: "announce_forward", via: "sendText" };
  } catch (err) {
    releaseInboundClaim(claimKey);
    if (isOutboundBlocked(err)) {
      console.warn("[waha] announce fallback blocked", { reason: err.reason, claimKey });
      return { skipped: err.reason || "outbound_blocked", action: "announce_forward" };
    }
    console.error("[waha] announce fallback falhou (claim liberado):", err.message);
    return { ok: false, action: "announce_forward", error: err.message };
  }
}

/**
 * Processa um evento WAHA (message / message.any).
 *
 * Persistência do grupão: ambos os eventos. Respostas (RAG/resumo): **só DM**.
 * Grupo de moradores: silêncio total, exceto o forward do announce.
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

  // Echo do forward no grupão: marca id (histórico / skip legado).
  if (storedGroup && msg.fromMe && isAnnounceBotOutbound(msg)) {
    rememberAnnounceOutbound(msg.id);
  }

  // Não responde às próprias mensagens.
  if (msg.fromMe) return { skipped: "fromMe", stored: storedGroup };

  // Replies (RAG/resumo) só no evento `message`.
  if (name === "message.any") {
    return { skipped: "message.any_no_reply", stored: storedGroup };
  }

  // Grupo geral: NUNCA responde — nem @menção, nem reply a msg do bot,
  // nem resumo/RAG/saudação/erro. Único envio = forward do announce (acima).
  if (storedGroup || !mayReplyInChat(msg.chatId)) {
    console.info("[waha] skip residents_group_silent", { chatId: msg.chatId });
    return { skipped: "residents_group_silent", stored: storedGroup };
  }

  // A partir daqui: só DM (ou chats que não são o grupão).
  if (msg.isGroup) {
    console.info("[waha] skip other_chat", {
      chatId: msg.chatId,
      configuredGroup: env.WAHA_GROUP_ID || null,
    });
    return { skipped: "other_chat" };
  }

  // Comando resumo — Gustavo (allowlist), só em DM.
  const resumoCmd = parseResumoCommand(msg.body, msg.botPhone);
  if (resumoCmd) {
    if (!isAllowlisted(msg.senderPhone, env.WAHA_SUMMARY_ALLOWLIST)) {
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
        purpose: "dm",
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
        purpose: "dm",
      }).catch(() => {});
      return { ok: false, action: "resumo", error: err.message };
    }
  }

  // Perguntas RAG: só DM ao bot.
  const question = stripBotAddressing(msg.body, msg.botPhone);
  if (!question || question.length < 3) {
    if (!claimInboundMessage(msg.id, "short")) {
      return { skipped: "duplicate" };
    }
    await sendText({
      chatId: msg.chatId,
      text: "Me manda uma pergunta sobre o condomínio (ex.: horário da academia?).",
      replyTo: msg.id,
      purpose: "dm",
    }).catch(() => {});
    return { skipped: "short" };
  }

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
      purpose: "dm",
    });
    return { ok: true, action: "ask", remaining: quota.remaining };
  } catch (err) {
    if (reservedId) releaseWahaAskSlot(reservedId);
    const text = err.message || "Não consegui responder agora.";
    await sendText({
      chatId: msg.chatId,
      text,
      replyTo: msg.id,
      purpose: "dm",
    }).catch(() => {});
    return { ok: false, action: "ask", error: err.message, status: err.status };
  }
}
