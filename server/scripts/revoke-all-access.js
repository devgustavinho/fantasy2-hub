/**
 * Revoga sessões JWT (bump de session_version) e, opcionalmente, API tokens f2h_
 * e inscrição de push.
 *
 * NÃO executar em produção a partir deste PR — só após deploy, via RUNBOOK.
 *
 * Uso:
 *   node --env-file=.env scripts/revoke-all-access.js
 *   node --env-file=.env scripts/revoke-all-access.js --also-api-tokens
 *   node --env-file=.env scripts/revoke-all-access.js --also-push
 *   node --env-file=.env scripts/revoke-all-access.js --also-api-tokens --also-push
 *   node --env-file=.env scripts/revoke-all-access.js --dry-run
 */
import { sqlite } from "../src/db/client.js";

function parseFlags(argv) {
  const flags = new Set(argv);
  return {
    alsoApiTokens: flags.has("--also-api-tokens"),
    alsoPush: flags.has("--also-push"),
    dryRun: flags.has("--dry-run"),
  };
}

export function revokeAllAccess(db, { alsoApiTokens = false, alsoPush = false, dryRun = false } = {}) {
  const before = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(session_version), 0) AS sumSv FROM users").get();

  let apiTokensRevoked = 0;
  let pushDeleted = 0;

  if (dryRun) {
    if (alsoApiTokens) {
      apiTokensRevoked = db
        .prepare(
          `SELECT COUNT(*) AS c FROM api_tokens
           WHERE revoked_at IS NULL`,
        )
        .get().c;
    }
    if (alsoPush) {
      pushDeleted = db.prepare("SELECT COUNT(*) AS c FROM push_subscriptions").get().c;
    }
    return {
      dryRun: true,
      usersTouched: before.c,
      sessionVersionBump: before.c,
      apiTokensRevoked,
      pushDeleted,
    };
  }

  const bump = db.prepare("UPDATE users SET session_version = session_version + 1");
  const tx = db.transaction(() => {
    bump.run();
    if (alsoApiTokens) {
      const result = db
        .prepare(
          `UPDATE api_tokens
           SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE revoked_at IS NULL`,
        )
        .run();
      apiTokensRevoked = result.changes;
    }
    if (alsoPush) {
      const result = db.prepare("DELETE FROM push_subscriptions").run();
      pushDeleted = result.changes;
    }
  });
  tx();

  const after = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(session_version), 0) AS sumSv FROM users").get();

  return {
    dryRun: false,
    usersTouched: after.c,
    sessionVersionBump: after.sumSv - before.sumSv,
    apiTokensRevoked,
    pushDeleted,
  };
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("revoke-all-access.js") ||
    process.argv[1].includes("revoke-all-access"));

if (isMain) {
  const flags = parseFlags(process.argv.slice(2));
  const result = revokeAllAccess(sqlite, flags);
  console.log(
    JSON.stringify(
      {
        ok: true,
        ...result,
        note: "JWTs antigos ficam inválidos no próximo request. Faça login de novo na rota oculta.",
      },
      null,
      2,
    ),
  );
}
