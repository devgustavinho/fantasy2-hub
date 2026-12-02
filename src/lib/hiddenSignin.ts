/**
 * Caminho de login oculto — vem só do build env (Cloudflare Pages).
 * Nunca hardcodear o valor de produção no repositório.
 */
export function getHiddenSigninPath(): string | null {
  const raw = import.meta.env.VITE_HIDDEN_SIGNIN_PATH;
  if (typeof raw !== "string") return null;
  const path = raw.trim();
  if (!path.startsWith("/") || path === "/" || path.includes("//") || path.includes("?")) {
    return null;
  }
  // Evita colidir com rotas internas conhecidas do app.
  const blocked = new Set([
    "/login",
    "/register",
    "/esqueci-senha",
    "/redefinir-senha",
    "/boas-vindas",
    "/perfil",
    "/admin",
  ]);
  if (blocked.has(path)) return null;
  return path;
}
