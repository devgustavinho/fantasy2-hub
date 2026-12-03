import { env } from "../../env.js";
import { digitsOnly, phoneFromJid, toChatId } from "./phones.js";

function baseUrl() {
  return String(env.WAHA_URL || "").replace(/\/+$/, "");
}

export function isWahaConfigured() {
  return Boolean(env.WAHA_ENABLED && baseUrl() && env.WAHA_API_KEY && env.WAHA_SESSION);
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: object }} [opts]
 */
export async function wahaFetch(path, { method = "GET", body } = {}) {
  if (!isWahaConfigured()) {
    const err = new Error("WAHA não configurado (WAHA_ENABLED / WAHA_URL / WAHA_API_KEY).");
    err.status = 503;
    throw err;
  }

  const url = `${baseUrl()}${path.startsWith("/") ? path : `/${path}`}`;
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Api-Key": env.WAHA_API_KEY,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const msg = data?.message || data?.error || `WAHA HTTP ${res.status}`;
    const err = new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    err.status = res.status >= 500 ? 502 : 400;
    err.waha = data;
    throw err;
  }
  return data;
}

/** Texto PT do follow-up que marca todos após encaminhar aviso. */
export const ANNOUNCE_MENTION_ALL_TEXT = "Aviso acima — atenção, moradores.";

/**
 * Monta o body de `POST /api/sendText` (puro — selftests).
 * @param {{ session: string, chatId: string, text: string, replyTo?: string | null, mentions?: string[] | null }} args
 */
export function buildSendTextBody({
  session,
  chatId,
  text,
  replyTo = null,
  mentions = null,
}) {
  const body = { session, chatId, text };
  if (replyTo) body.reply_to = replyTo;
  if (Array.isArray(mentions) && mentions.length > 0) {
    body.mentions = mentions;
  }
  return body;
}

/**
 * @param {{ chatId: string, text: string, replyTo?: string | null, mentions?: string[] | null }} args
 */
export async function sendText({ chatId, text, replyTo = null, mentions = null }) {
  const body = buildSendTextBody({
    session: env.WAHA_SESSION,
    chatId,
    text,
    replyTo,
    mentions,
  });
  return wahaFetch("/api/sendText", { method: "POST", body });
}

/**
 * Converte participante WAHA → { jid, at } para sendText.
 * Prefere telefone (@c.us); aceita @lid. Ignora role left / sem id.
 * @param {object} participant
 * @param {string} [botPhone]
 * @returns {{ jid: string, at: string } | null}
 */
export function participantToMention(participant, botPhone = "") {
  if (!participant || typeof participant !== "object") return null;
  const role = String(participant.role || "").toLowerCase();
  if (role === "left") return null;

  const id = String(
    participant.id || participant.JID || participant.jid || "",
  ).trim();
  const pnRaw = String(
    participant.phoneNumber ||
      participant.PhoneNumber ||
      participant.pn ||
      "",
  ).trim();

  let jid = "";
  let dig = "";

  if (pnRaw) {
    dig = digitsOnly(pnRaw);
    jid = pnRaw.includes("@")
      ? toChatId(pnRaw)
      : dig
        ? `${dig}@c.us`
        : "";
  } else if (id.endsWith("@c.us") || id.endsWith("@s.whatsapp.net")) {
    dig = phoneFromJid(id);
    jid = toChatId(id);
  } else if (id.endsWith("@lid")) {
    dig = phoneFromJid(id);
    jid = id;
  }

  if (!jid || !dig) return null;
  if (botPhone && digitsOnly(botPhone) && dig === digitsOnly(botPhone)) {
    return null;
  }
  return { jid, at: `@${dig}` };
}

/**
 * Monta texto + mentions a partir da lista de participantes (puro).
 * `mentions: ["all"]` sozinho falha em engines antigas / grupos LID — por isso
 * preferimos JIDs explícitos e `@` no texto (exigência WAHA p/ menção).
 * @param {{ text?: string, participants?: object[], botPhone?: string }} args
 */
export function buildMentionAllContent({
  text = ANNOUNCE_MENTION_ALL_TEXT,
  participants = [],
  botPhone = "",
} = {}) {
  const base = String(text || ANNOUNCE_MENTION_ALL_TEXT).trim() || ANNOUNCE_MENTION_ALL_TEXT;
  const seen = new Set();
  const mentions = [];
  const ats = [];

  for (const p of participants || []) {
    const m = participantToMention(p, botPhone);
    if (!m || seen.has(m.jid)) continue;
    seen.add(m.jid);
    mentions.push(m.jid);
    ats.push(m.at);
  }

  if (mentions.length === 0) {
    return { text: base, mentions: ["all"], via: "all_keyword" };
  }

  return {
    text: `${base}\n${ats.join(" ")}`,
    mentions,
    via: "participants",
  };
}

/**
 * Lista participantes do grupo (v2, fallback v1).
 * @param {string} groupId
 * @returns {Promise<object[]>}
 */
export async function getGroupParticipants(groupId) {
  const session = encodeURIComponent(env.WAHA_SESSION || "");
  const id = encodeURIComponent(String(groupId || "").trim());
  if (!session || !id) return [];

  try {
    const data = await wahaFetch(`/api/${session}/groups/${id}/participants/v2`);
    if (Array.isArray(data)) return data;
  } catch (err) {
    console.warn("[waha] participants/v2 falhou:", err.message);
  }

  try {
    const data = await wahaFetch(`/api/${session}/groups/${id}/participants`);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.participants)) return data.participants;
  } catch (err) {
    console.warn("[waha] participants falhou:", err.message);
  }
  return [];
}

/**
 * Follow-up no grupo de moradores: marca todos.
 * 1) Busca participantes e manda @ no texto + mentions[] (confiável).
 * 2) Se a lista vier vazia, cai em mentions:["all"] (WAHA ≥ 2025.11.1).
 * @param {{ chatId: string, text?: string, botPhone?: string }} args
 */
export async function sendMentionAll({
  chatId,
  text = ANNOUNCE_MENTION_ALL_TEXT,
  botPhone = env.WAHA_BOT_PHONE,
}) {
  const participants = await getGroupParticipants(chatId);
  const built = buildMentionAllContent({ text, participants, botPhone });
  console.info("[waha] mention all", {
    chatId,
    via: built.via,
    mentionCount: built.mentions.length,
  });
  return sendText({ chatId, text: built.text, mentions: built.mentions });
}

/**
 * Encaminha uma mensagem existente (preserva mídia).
 * @param {{ chatId: string, messageId: string }} args
 */
export async function forwardMessage({ chatId, messageId }) {
  return wahaFetch("/api/forwardMessage", {
    method: "POST",
    body: {
      session: env.WAHA_SESSION,
      chatId,
      messageId,
    },
  });
}

/**
 * @param {{ url?: string | null, mimetype?: string | null, filename?: string | null }} media
 * @returns {string | null}
 */
function mediaUrlWithKey(media) {
  const raw = String(media?.url || "").trim();
  if (!raw) return null;
  if (!env.WAHA_API_KEY) return raw;
  try {
    const u = new URL(raw);
    if (!u.searchParams.has("x-api-key") && !u.searchParams.has("X-Api-Key")) {
      u.searchParams.set("x-api-key", env.WAHA_API_KEY);
    }
    return u.toString();
  } catch {
    return raw;
  }
}

/**
 * Envia mídia (imagem / vídeo / arquivo genérico) a partir de URL do WAHA.
 * @param {{ chatId: string, media: { url?: string, mimetype?: string, filename?: string }, caption?: string }} args
 */
export async function sendMediaFromUrl({ chatId, media, caption = "" }) {
  const url = mediaUrlWithKey(media);
  if (!url) {
    const err = new Error("Mídia sem URL (WAHA não baixou o arquivo).");
    err.status = 400;
    throw err;
  }

  const mimetype = String(media?.mimetype || "").toLowerCase();
  const filename =
    String(media?.filename || "").trim() ||
    (mimetype.startsWith("image/")
      ? "imagem.jpg"
      : mimetype.startsWith("video/")
        ? "video.mp4"
        : "arquivo");

  const file = { url, mimetype: media?.mimetype || undefined, filename };
  const body = {
    session: env.WAHA_SESSION,
    chatId,
    file,
  };
  if (caption) body.caption = caption;

  let path = "/api/sendFile";
  if (mimetype.startsWith("image/")) path = "/api/sendImage";
  else if (mimetype.startsWith("video/")) path = "/api/sendVideo";
  else if (mimetype.startsWith("audio/")) path = "/api/sendVoice";

  return wahaFetch(path, { method: "POST", body });
}
