# Fantasy 2 Hub

Hub do condomínio Fantasy 2 (acesso público **descontinuado** — ver
`docs/RUNBOOK-DISCONTINUE-PUBLIC.md`). Mantenedores entram só pela rota oculta configurada em
`VITE_HIDDEN_SIGNIN_PATH` no build do Cloudflare Pages.

Historicamente: pautas de assembleia — condôminos cadastram pautas, votam a favor/contra,
comentam, e a administração marca quando uma pauta foi levada a uma assembleia.

## Estrutura

- `/` — frontend (Vite + React + TypeScript + Tailwind + shadcn/ui), hospedado no Cloudflare Pages.
- `/server` — backend (Node + Express puro, JavaScript ESM, sem build step). Roda numa VPS que
  também hospeda o `getflix` (projeto separado), mas com usuário de sistema, diretório e systemd
  próprios (`fantasy2hub`, `/home/fantasy2hub`) — nenhum arquivo é compartilhado entre os dois.
- MCP remoto em `POST /mcp` na API (Cursor via URL + API token `f2h_…`; JWT de sessão ainda aceito com depreciação); pacote `mcp/` stdio é opcional p/ devs — ver `mcp/README.md` e Perfil → Avançado → Gerar token de API.

## Desenvolvimento local

Requer **Node.js 22** (LTS). Node 26 quebra o build nativo do `better-sqlite3`.


```bash
# backend
cd server
npm install
cp .env.example .env
node src/db/migrate.js
node src/db/seed-apartments.js
npm run dev

# frontend (em outro terminal, na raiz do repo)
npm install
npm run dev
```

Veja `server/README.md` para convenções do backend e `docs/RUNBOOK-DEPLOY.md` para o passo a passo
de deploy na VPS + Cloudflare Pages.
