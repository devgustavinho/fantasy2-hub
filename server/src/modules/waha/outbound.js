/**
 * Guard único de saída WAHA: nenhum envio a @g.us exceto forward do announce.
 * Kill switch, rate limit por grupo, redirect de teste, alerta ao dono (DM).
 */
import { env } from "../../env.js";
import { digitsOnly, isGroupJid, toChatId } from "./phones.js";

/** Único purpose permitido para chat de grupo. */
export const PURPOSE_ANNOUNCE_FORWARD = "announce_forward";

/** Texto do follow-up #78 — nunca mais enviar a @g.us (qualquer grafia). */
export const LEGACY_MENTION_FOLLOWUP_TEXT = "Aviso acima — atenção, moradores.";

const DEFAULT_MAX_PER_MINUTE = 1;
const DEFAULT_MAX_PER_HOUR = 5;
const ALERT_COOLDOWN_MS = 60 * 60 * 1000;

/** Depth > 0 = chamada passou por withOutboundGate / beginOutboundGate. */
let outboundGateDepth = 0;

export function beginOutboundGate() {
  outboundGateDepth += 1;
}

export function endOutboundGate() {
  outboundGateDepth = Math.max(0, outboundGateDepth - 1);
}

export function isOutboundGateActive() {
  return outboundGateDepth > 0;
}

/**
 * Normaliza para comparar o follow-up legado (hífen/emdash, maiúsculas, pontuação).
 * @param {string} text
 */
export function normalizeOutboundText(text) {
  return String(text || "")
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[.!?…]+$/u, "");
}

const BANNED_GROUP_TEXTS = new Set([
  normalizeOutboundText(LEGACY_MENTION_FOLLOWUP_TEXT),
  normalizeOutboundText("Aviso acima - Atenção, moradores"),
  normalizeOutboundText("Aviso acima - atenção, moradores."),
]);

/** Follow-up #78 (e variantes) — proibido em qualquer envio a grupo. */
export function isBannedGroupSendText(text) {
  const n = normalizeOutboundText(text);
  if (!n) return false;
  if (BANNED_GROUP_TEXTS.has(n)) return true;
  // Contém o núcleo “aviso acima” + “moradores” (variações).
  return n.includes("aviso acima") && n.includes("moradores") && n.includes("aten");
}

/** @type {Map<string, number[]>} */
const sendTimestampsByGroup = new Map();
/** @type {Map<string, number>} */
const lastAlertAtByKey = new Map();

/** @type {((args: { chatId: string, text: string, purpose?: string }) => Promise<unknown>) | null} */
let alertSender = null;

/**
 * Injeta o sender de alerta (evita ciclo client ↔ outbound).
 * @param {typeof alertSender} fn
 */
export function setOutboundAlertSender(fn) {
  alertSender = fn;
}

/** Só para selftests. */
export function resetOutboundStateForTests() {
  sendTimestampsByGroup.clear();
  lastAlertAtByKey.clear();
}

export function isGroupChatId(chatId) {
  return isGroupJid(chatId);
}

/**
 * Destino do forward announce → moradores (ou grupo de teste).
 * `WAHA_ANNOUNCE_FORWARD_TO` redireciona (modo teste); senão `WAHA_GROUP_ID`.
 */
export function resolveAnnounceForwardDest(
  residentsGroupId = env.WAHA_GROUP_ID,
  testRedirect = env.WAHA_ANNOUNCE_FORWARD_TO,
) {
  const redirect = String(testRedirect || "").trim();
  if (redirect) return redirect;
  return String(residentsGroupId || "").trim();
}

export function isGroupSendEnabled(flag = env.WAHA_GROUP_SEND_ENABLED) {
  return flag !== false;
}

/**
 * @param {{ chatId: string, purpose?: string, kind?: string, text?: string | null, groupSendEnabled?: boolean }} args
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function evaluateOutboundGate({
  chatId,
  purpose = "dm",
  kind = "send",
  text = null,
  groupSendEnabled = env.WAHA_GROUP_SEND_ENABLED,
}) {
  const id = String(chatId || "").trim();
  if (!id) {
    return { ok: false, reason: "empty_chat" };
  }
  if (!isGroupChatId(id)) {
    return { ok: true };
  }

  if (!isGroupSendEnabled(groupSendEnabled)) {
    return { ok: false, reason: "kill_switch" };
  }

  if (purpose !== PURPOSE_ANNOUNCE_FORWARD) {
    return { ok: false, reason: "group_send_forbidden" };
  }

  // Mesmo no path announce: nunca reenviar o follow-up “marcar todos”.
  if (
    (kind === "sendText" || kind === "sendMedia") &&
    text != null &&
    isBannedGroupSendText(text)
  ) {
    return { ok: false, reason: "banned_followup_text" };
  }

  return { ok: true };
}

/**
 * Checa limites sem consumir (consumo só após envio OK — permite fallback announce).
 * @param {string} chatId
 * @param {number} now
 * @param {{ maxPerMinute?: number, maxPerHour?: number }} [limits]
 * @returns {{ ok: true } | { ok: false, reason: 'rate_limit_minute' | 'rate_limit_hour' }}
 */
export function checkGroupSendSlot(
  chatId,
  now = Date.now(),
  {
    maxPerMinute = DEFAULT_MAX_PER_MINUTE,
    maxPerHour = DEFAULT_MAX_PER_HOUR,
  } = {},
) {
  const id = String(chatId || "").trim();
  if (!id || !isGroupChatId(id)) return { ok: true };

  const minuteAgo = now - 60_000;
  const hourAgo = now - 3_600_000;
  let stamps = sendTimestampsByGroup.get(id) || [];
  stamps = stamps.filter((t) => t > hourAgo);
  sendTimestampsByGroup.set(id, stamps);

  const inMinute = stamps.filter((t) => t > minuteAgo).length;
  if (inMinute >= maxPerMinute) {
    return { ok: false, reason: "rate_limit_minute" };
  }
  if (stamps.length >= maxPerHour) {
    return { ok: false, reason: "rate_limit_hour" };
  }
  return { ok: true };
}

/** Registra envio bem-sucedido a um grupo (após a rede). */
export function recordGroupSend(chatId, now = Date.now()) {
  const id = String(chatId || "").trim();
  if (!id || !isGroupChatId(id)) return;
  const hourAgo = now - 3_600_000;
  let stamps = sendTimestampsByGroup.get(id) || [];
  stamps = stamps.filter((t) => t > hourAgo);
  stamps.push(now);
  sendTimestampsByGroup.set(id, stamps);
}

/** check + record (selftests / atalho). */
export function tryConsumeGroupSendSlot(chatId, now = Date.now(), limits) {
  const check = checkGroupSendSlot(chatId, now, limits);
  if (!check.ok) return check;
  recordGroupSend(chatId, now);
  return { ok: true };
}

/**
 * Primeiro número de WAHA_SUMMARY_ALLOWLIST → JID DM (dono / Gustavo).
 * Destino do resumo = o chat privado de quem manda `resumo` (allowlist);
 * o alerta de flood usa o **primeiro** da mesma lista.
 */
export function ownerAlertChatId(allowlist = env.WAHA_SUMMARY_ALLOWLIST) {
  const first = String(allowlist || "")
    .split(/[,;\s]+/)
    .map((p) => digitsOnly(p))
    .find(Boolean);
  if (!first) return "";
  return toChatId(first);
}

/**
 * @param {string} key
 * @param {number} [now]
 * @param {number} [cooldownMs]
 */
export function shouldSendAlert(key, now = Date.now(), cooldownMs = ALERT_COOLDOWN_MS) {
  const k = String(key || "");
  if (!k) return false;
  const prev = lastAlertAtByKey.get(k) || 0;
  if (now - prev < cooldownMs) return false;
  lastAlertAtByKey.set(k, now);
  return true;
}

function logBlocked({ reason, kind, chatId, purpose }) {
  const suffix = String(chatId || "").includes("@")
    ? String(chatId).slice(-18)
    : "(none)";
  console.warn("[waha] outbound blocked", {
    reason,
    kind,
    purpose: purpose || null,
    chatSuffix: suffix,
    group: isGroupChatId(chatId),
  });
}

/**
 * Gate + rate limit antes de qualquer envio. DM passa; grupo só announce_forward.
 * @param {{ chatId: string, purpose?: string, kind: string, text?: string | null }} args
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export async function authorizeOutbound({
  chatId,
  purpose = "dm",
  kind,
  text = null,
}) {
  const gate = evaluateOutboundGate({ chatId, purpose, kind, text });
  if (!gate.ok) {
    logBlocked({ reason: gate.reason, kind, chatId, purpose });
    return gate;
  }

  if (!isGroupChatId(chatId)) {
    return { ok: true };
  }

  const slot = checkGroupSendSlot(chatId);
  if (!slot.ok) {
    logBlocked({ reason: slot.reason, kind, chatId, purpose });
    await maybeAlertOwnerRateLimit(chatId, slot.reason);
    return slot;
  }

  return { ok: true };
}

/** Após envio de rede OK a @g.us. */
export function noteOutboundSuccess(chatId) {
  recordGroupSend(chatId);
}

async function maybeAlertOwnerRateLimit(chatId, reason) {
  const owner = ownerAlertChatId();
  if (!owner || !alertSender) return;

  const alertKey = `rate_limit:${String(chatId).slice(0, 32)}`;
  if (!shouldSendAlert(alertKey)) return;

  const text =
    reason === "rate_limit_hour"
      ? "⚠️ Bot WAHA: limite de envios ao grupo (5/hora) atingido. Novos envios a grupos estão bloqueados temporariamente."
      : "⚠️ Bot WAHA: limite de envios ao grupo (1/minuto) atingido. Novos envios a grupos estão bloqueados temporariamente.";

  try {
    await alertSender({
      chatId: owner,
      text,
      purpose: "owner_alert",
    });
  } catch (err) {
    console.warn("[waha] rate-limit alert failed:", err?.message || err);
  }
}

/**
 * Erro tipado quando o guard bloqueia.
 * @param {string} reason
 */
export function outboundBlockedError(reason) {
  const err = new Error(`WAHA outbound blocked: ${reason}`);
  err.code = "WAHA_OUTBOUND_BLOCKED";
  err.reason = reason;
  err.status = 429;
  return err;
}
