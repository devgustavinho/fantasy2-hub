/** Resposta padrão para endpoints públicos desligados na descontinuação. */
export const PUBLIC_ACCESS_GONE_MESSAGE =
  "O Fantasy 2 Hub foi descontinuado para acesso público.";

export function rejectPublicAccess(_req, res) {
  return res.status(410).json({
    code: "public_access_discontinued",
    message: PUBLIC_ACCESS_GONE_MESSAGE,
  });
}
