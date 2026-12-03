import { env } from "../../env.js";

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
 * WAHA: `mentions: ["all"]` marca todos no grupo (bot precisa ser admin).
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
 * Follow-up no grupo de moradores: menciona todos (`mentions: ["all"]`).
 * @param {{ chatId: string, text?: string }} args
 */
export async function sendMentionAll({
  chatId,
  text = ANNOUNCE_MENTION_ALL_TEXT,
}) {
  return sendText({ chatId, text, mentions: ["all"] });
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
