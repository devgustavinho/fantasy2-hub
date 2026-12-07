/**
 * Smoke: node src/modules/waha/announce.forward.selftest.js
 * ALLOWLIST de tipos no forward announce → moradores.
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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const {
  ANNOUNCE_FORWARD_ALLOWED_TYPES,
  evaluateAnnounceForwardContent,
  extractWahaInnerMessageTypes,
  shouldForwardAnnounce,
} = await import("./detect.js");

const ANNOUNCE = "120363291705402937@g.us";

assert(
  ANNOUNCE_FORWARD_ALLOWED_TYPES.includes("conversation"),
  "allowlist tem conversation",
);
assert(
  ANNOUNCE_FORWARD_ALLOWED_TYPES.includes("documentWithCaptionMessage"),
  "allowlist tem documentWithCaptionMessage",
);

function payload(message, extra = {}) {
  return {
    body: extra.body ?? "",
    hasMedia: extra.hasMedia ?? false,
    media: extra.media,
    _data: { message },
  };
}

// --- passam (posts reais) ---
assert(
  evaluateAnnounceForwardContent(
    payload({ conversation: "Aviso: elevador em manutenção" }, {
      body: "Aviso: elevador em manutenção",
    }),
  ).ok === true,
  "conversation com texto → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload(
      { extendedTextMessage: { text: "Reunião às 19h" } },
      { body: "Reunião às 19h" },
    ),
  ).ok === true,
  "extendedTextMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload(
      { imageMessage: { caption: "Foto do aviso", url: "https://x/a.jpg" } },
      { body: "Foto do aviso", hasMedia: true, media: { url: "https://x/a.jpg" } },
    ),
  ).ok === true,
  "imageMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload({ videoMessage: { caption: "" } }, { hasMedia: true }),
  ).ok === true,
  "videoMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload({ documentMessage: { fileName: "edital.pdf" } }, { hasMedia: true }),
  ).ok === true,
  "documentMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload(
      { documentWithCaptionMessage: { caption: "Edital" } },
      { body: "Edital", hasMedia: true },
    ),
  ).ok === true,
  "documentWithCaptionMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload({ audioMessage: { seconds: 3 } }, { hasMedia: true }),
  ).ok === true,
  "audioMessage → forward",
);

assert(
  evaluateAnnounceForwardContent(
    payload({ pttMessage: { seconds: 2 } }, { hasMedia: true }),
  ).ok === true,
  "pttMessage → forward",
);

// SKDM junto com post real → ainda ok
assert(
  evaluateAnnounceForwardContent(
    payload(
      {
        conversation: "Aviso importante",
        senderKeyDistributionMessage: { groupId: ANNOUNCE },
      },
      { body: "Aviso importante" },
    ),
  ).ok === true,
  "conversation + SKDM → forward",
);

// Engine sem _data.message, só body
assert(
  evaluateAnnounceForwardContent({ body: "Só body", hasMedia: false }).ok === true,
  "body sem tipos → inferred ok",
);

// --- ignorados ---
const comment = evaluateAnnounceForwardContent(
  payload({ encCommentMessage: { targetMessageKey: { id: "x" } } }, { body: "" }),
);
assert(comment.ok === false && comment.reason === "type_not_allowed", "encCommentMessage → skip");
assert(comment.types.includes("encCommentMessage"), "log types tem encComment");

const encReact = evaluateAnnounceForwardContent(
  payload({ encReactionMessage: { key: { id: "y" } } }),
);
assert(
  encReact.ok === false && encReact.reason === "type_not_allowed",
  "encReactionMessage → skip",
);

const react = evaluateAnnounceForwardContent(
  payload({ reactionMessage: { text: "👍", key: { id: "z" } } }),
);
assert(react.ok === false && react.reason === "type_not_allowed", "reactionMessage → skip");

const protocol = evaluateAnnounceForwardContent(
  payload({ protocolMessage: { type: "REVOKE", key: { id: "r" } } }),
);
assert(protocol.ok === false && protocol.reason === "type_not_allowed", "protocolMessage → skip");

const poll = evaluateAnnounceForwardContent(
  payload({ pollUpdateMessage: { pollCreationMessageKey: { id: "p" } } }),
);
assert(poll.ok === false && poll.reason === "type_not_allowed", "pollUpdateMessage → skip");

const skdmOnly = evaluateAnnounceForwardContent(
  payload({ senderKeyDistributionMessage: { groupId: ANNOUNCE } }),
);
assert(
  skdmOnly.ok === false &&
    (skdmOnly.reason === "empty_payload" || skdmOnly.reason === "no_content"),
  "SKDM sozinho → skip",
);

const emptyConv = evaluateAnnounceForwardContent(
  payload({ conversation: "" }, { body: "", hasMedia: false }),
);
assert(emptyConv.ok === false && emptyConv.reason === "no_content", "conversation vazia → skip");

const emptyAll = evaluateAnnounceForwardContent({
  body: "",
  hasMedia: false,
  _data: { message: {} },
});
assert(emptyAll.ok === false, "payload vazio → skip");

assert(
  extractWahaInnerMessageTypes(
    payload({ encCommentMessage: {}, senderKeyDistributionMessage: {} }),
  ).includes("encCommentMessage"),
  "extract types",
);

// Gate de evento continua independente
assert(
  shouldForwardAnnounce({
    eventName: "message",
    fromMe: false,
    chatId: ANNOUNCE,
    announceGroupId: ANNOUNCE,
  }) === true,
  "shouldForwardAnnounce message ok",
);

console.log("waha announce.forward.selftest: ok");
