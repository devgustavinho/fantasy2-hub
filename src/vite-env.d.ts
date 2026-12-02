/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Caminho não óbvio do login (ex.: /algum-caminho). Só no build/env do Pages. */
  readonly VITE_HIDDEN_SIGNIN_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
