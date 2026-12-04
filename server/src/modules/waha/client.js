import { env } from "../../env.js";
import {
  authorizeOutbound,
  beginOutboundGate,
  endOutboundGate,
  isGroupChatId,
  isOutboundGateActive,
  noteOutboundSuccess,
  outboundBlockedError,
  setOutboundAlertSender,
} from "./outbound.js";

function baseUrl() {
  return String(env.WAHA_URL || "").replace(/\/+$/, "");
}

export function isWahaConfigured() {
  return Boolean(env.WAHA_ENABLED && baseUrl() && env.WAHA_API_KEY && env.WAHA_SESSION);
}

/** Paths de envio — exigem gate ativo (não chamar wahaFetch direto). */
export function isWahaSendPath(path) {
  const p = String(path || "").split("?")[0];
  return (
    p === "/api/sendText" ||
    p === "/api/forwardMessage" ||
    p === "/api/sendImage" ||
    p === "/api/sendFile" ||
    p === "/api/sendVideo" ||
    p === "/api/sendVoice" ||
    p.endsWith("/sendText") ||
    p.endsWith("/forwardMessage")
  );
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: object }} [opts]
 */
export async function wahaFetch(path, { method = "GET", body } = {}) {
  const m = String(method || "GET").toUpperCase();
  // Gate antes do configured: bloqueia bypass mesmo com WAHA off / em testes.
  if (m !== "GET" && m !== "HEAD" && isWahaSendPath(path) && !isOutboundGateActive()) {
    console.warn("[waha] outbound blocked", {
      reason: "ungated_send",
      kind: "wahaFetch",
      path: String(path).slice(0, 64),
    });
    throw outboundBlockedError("ungated_send");
  }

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

/**
 * Todo envio passa pelo guard (grupo = só announce_forward + rate/kill).
 * @param {{ chatId: string, purpose?: string, kind: string, text?: string | null }} gate
 * @param {() => Promise<unknown>} sendFn
 */
async function withOutboundGate(gate, sendFn) {
  const auth = await authorizeOutbound(gate);
  if (!auth.ok) throw outboundBlockedError(auth.reason);
  beginOutboundGate();
  try {
    const result = await sendFn();
    if (isGroupChatId(gate.chatId)) noteOutboundSuccess(gate.chatId);
    return result;
  } finally {
    endOutboundGate();
  }
}

/**
 * @param {{ chatId: string, text: string, replyTo?: string | null, purpose?: string }} args
 */
export async function sendText({ chatId, text, replyTo = null, purpose = "dm" }) {
  return withOutboundGate({ chatId, purpose, kind: "sendText", text }, () => {
    const body = {
      session: env.WAHA_SESSION,
      chatId,
      text,
    };
    if (replyTo) body.reply_to = replyTo;
    return wahaFetch("/api/sendText", { method: "POST", body });
  });
}

/**
 * Encaminha uma mensagem existente (preserva mídia).
 * @param {{ chatId: string, messageId: string, purpose?: string }} args
 */
export async function forwardMessage({
  chatId,
  messageId,
  purpose = "announce_forward",
}) {
  return withOutboundGate({ chatId, purpose, kind: "forwardMessage" }, () =>
    wahaFetch("/api/forwardMessage", {
      method: "POST",
      body: {
        session: env.WAHA_SESSION,
        chatId,
        messageId,
      },
    }),
  );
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
 * @param {{ chatId: string, media: { url?: string, mimetype?: string, filename?: string }, caption?: string, purpose?: string }} args
 */
export async function sendMediaFromUrl({
  chatId,
  media,
  caption = "",
  purpose = "announce_forward",
}) {
  return withOutboundGate(
    { chatId, purpose, kind: "sendMedia", text: caption },
    () => {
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
    },
  );
}

// Alertas de rate-limit ao dono (DM) — purpose owner_alert nunca é @g.us.
setOutboundAlertSender(({ chatId, text, purpose }) =>
  sendText({ chatId, text, purpose: purpose || "owner_alert" }),
);
