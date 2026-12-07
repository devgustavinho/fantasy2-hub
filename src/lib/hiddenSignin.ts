/** Caminho de login oculto — fixo no código (não usa variável de ambiente). */
export const HIDDEN_SIGNIN_PATH = "/admin-login";

export function getHiddenSigninPath(): string {
  return HIDDEN_SIGNIN_PATH;
}
