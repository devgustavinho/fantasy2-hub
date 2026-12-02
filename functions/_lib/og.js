/**
 * Injeta meta OG/Twitter no HTML da SPA (Cloudflare Pages + HTMLRewriter).
 * Com o Hub descontinuado publicamente, OG sempre reflete o encerramento.
 */

export const DEFAULT_API_URL = "https://api-fantasy2.gcsolutions-devs.com.br";
export const DEFAULT_APP_NAME = "Fantasy 2 Hub";

const DISCONTINUED_TITLE = "Fantasy 2 Hub — descontinuado";
const DISCONTINUED_DESCRIPTION =
  "O Fantasy 2 Hub foi descontinuado. Até mais e obrigado pelos peixes.";

export function apiBase(env) {
  const raw = (env && (env.API_URL || env.VITE_API_URL)) || DEFAULT_API_URL;
  return String(raw).replace(/\/+$/, "");
}

export function escapeAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function fetchOgJson(_env, _path) {
  // API OG pública desligada — Functions não buscam mais metadados de pautas/negócios.
  return null;
}

/** @deprecated use fetchOgJson */
export const fetchTopicOg = fetchOgJson;

export function buildMetaHtml({ title, description, url, image, twitterCard = "summary" }) {
  const t = escapeAttr(title);
  const d = escapeAttr(description);
  const u = escapeAttr(url);
  const img = escapeAttr(image);
  const card = escapeAttr(twitterCard);
  return [
    `<title>${t}</title>`,
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta name="description" content="${d}" />`,
    `<meta property="og:site_name" content="${escapeAttr(DEFAULT_APP_NAME)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${u}" />`,
    `<meta property="og:image" content="${img}" />`,
    `<meta name="twitter:card" content="${card}" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${img}" />`,
  ].join("");
}

/** Remove title/OG padrão e injeta OG no <head> (crawlers usam a 1ª meta — sem duplicar). */
export function injectOg(htmlResponse, meta) {
  const tags = buildMetaHtml(meta);
  return new HTMLRewriter()
    .on("title", {
      element(el) {
        el.remove();
      },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.remove();
      },
    })
    .on('meta[name="robots"]', {
      element(el) {
        el.remove();
      },
    })
    .on('meta[property^="og:"]', {
      element(el) {
        el.remove();
      },
    })
    .on('meta[name^="twitter:"]', {
      element(el) {
        el.remove();
      },
    })
    .on("head", {
      element(el) {
        el.append(tags, { html: true });
      },
    })
    .transform(htmlResponse);
}

/** Sempre serve a SPA com meta de descontinuação (payload OG ignorado). */
export async function serveSpaWithOg(context, _payload) {
  const { request, env } = context;
  const origin = new URL(request.url).origin;
  const assetRes = await env.ASSETS.fetch(new URL("/index.html", request.url));

  return injectOg(assetRes, {
    title: DISCONTINUED_TITLE,
    description: DISCONTINUED_DESCRIPTION,
    url: request.url.split("?")[0],
    image: `${origin}/logo.png`,
    twitterCard: "summary",
  });
}
