# Runbook — descontinuação do acesso público (pós-merge)

Este documento é o checklist **após** merge do PR de descontinuação.  
**Não** rode o script de revogação nem altere produção só porque o PR existe.

## 1. Cloudflare Pages (frontend)

No projeto Pages do Fantasy 2 Hub (`fantasy2-hub.pages.dev`):

1. **Settings → Environment variables** (Production):
   - Confirme `VITE_API_URL` apontando para a API.
   - Defina `VITE_HIDDEN_SIGNIN_PATH` com um caminho **não óbvio** que comece com `/`
     (ex. um slug longo aleatório). **Não** use `/login`, `/register`, `/admin`, `/perfil`.
   - O valor **não** deve ser commitado no repositório.
2. Dispare um novo deploy/build do Pages para o commit mergeado (Git push em `main`
   ou “Retry deployment”), para o build embutir a env no bundle.
3. Após o deploy:
   - `https://fantasy2-hub.pages.dev/` deve mostrar só a página de descontinuação
     (frase *Até mais e obrigado pelos peixes*).
   - `/login`, `/register`, rotas antigas e URLs inventadas → mesma página.
   - A rota oculta (valor de `VITE_HIDDEN_SIGNIN_PATH`) abre o formulário de login
     com `noindex` (sem links de cadastro / esqueci senha).
4. PWA: abra o app instalado; o service worker novo (`f2h-discontinued-v1`) deve
   `skipWaiting` / `clientsClaim` e limpar caches antigos. Se ainda aparecer shell
   antigo, force fechar o PWA e reabrir (ou limpe dados do site uma vez).

## 2. Backend (VPS)

1. Deploy normal do servidor (Actions `deploy-server` / fluxo já documentado em
   `docs/RUNBOOK-DEPLOY.md`) **incluindo** `npm run db:migrate` para aplicar
   `0051_session_version.sql`.
2. Confirme que endpoints públicos respondem **410**:
   - `POST /auth/register`
   - `POST /auth/forgot-password`
   - `POST /auth/reset-password`
   - `GET /apartments?tower=1`
   - `GET /welcome`
   - `POST /stats/visit`
   - `GET /topics/og/...` e `GET /services/og/...`
3. Login autenticado (`POST /auth/login`, WebAuthn) continua funcionando.

## 3. Revogação de sessões (manual, na VPS)

Só depois do backend novo estar no ar:

```bash
cd /home/fantasy2hub/fantasy2-hub/server
# dry-run (não altera nada)
node --env-file=.env scripts/revoke-all-access.js --dry-run --also-api-tokens --also-push

# aplicação real — bump de session_version em TODOS os usuários
node --env-file=.env scripts/revoke-all-access.js --also-api-tokens --also-push
```

Flags:

| Flag | Efeito |
|------|--------|
| _(nenhuma)_ | Só `UPDATE users SET session_version = session_version + 1` (invalida JWTs) |
| `--also-api-tokens` | Revoga todos os `f2h_` ainda ativos |
| `--also-push` | Apaga todas as `push_subscriptions` |
| `--dry-run` | Conta o que seria afetado, sem escrever |

Depois da revogação, Gustavo (e quem mais for mantenedor) faz login de novo pela
rota oculta. Tokens MCP e push precisam ser recriados se `--also-api-tokens` /
`--also-push` foram usados.

## 4. Auditoria — exposição ainda sem auth (intencional ou residual)

Desligados neste PR (410 / auth):

- Cadastro, forgot/reset password, convite familiar
- Lista pública de apartamentos
- Welcome pública
- Beacon `POST /stats/visit`
- OG de pautas/negócios
- VAPID public key agora exige sessão

Ainda alcançáveis **sem** sessão JWT (listar no PR / aceitar risco operacional):

| Endpoint | Motivo |
|----------|--------|
| `GET /health` | Healthcheck de deploy / proxy |
| `POST /auth/login` | Login do mantenedor (rota front oculta) |
| `POST /auth/2fa/*` (setup confirm / verify) | Continuação do login com 2FA |
| `POST /webauthn/login/options\|verify` | Login por passkey |
| `POST /waha/webhook` | Bot WhatsApp; proteger com `WAHA_WEBHOOK_SECRET` |
| `POST /mcp` | MCP remoto; exige Bearer `f2h_` ou JWT (não é anônimo) |

Cloudflare Pages Functions (`/t`, `/n`, …) continuam servindo a SPA; com OG da API
em 410, o HTML cai no meta padrão de descontinuação do `index.html`.
