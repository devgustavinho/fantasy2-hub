import { sqlite } from "../../db/client.js";
import { wahaMessageIdsMatch } from "./detect.js";

const CLAIM_RETENTION_MS = 48 * 60 * 60 * 1000;

const insertClaim = sqlite.prepare(`
  INSERT OR IGNORE INTO waha_inbound_claims (message_id, claimed_at, action)
  VALUES (?, ?, ?)
`);

const upsertAnnounceOutbound = sqlite.prepare(`
  INSERT INTO waha_inbound_claims (message_id, claimed_at, action)
  VALUES (?, ?, 'announce_outbound')
  ON CONFLICT(message_id) DO UPDATE SET action = 'announce_outbound'
`);

const selectAnnounceOutboundExact = sqlite.prepare(`
  SELECT 1 AS ok FROM waha_inbound_claims
  WHERE message_id = ? AND action = 'announce_outbound'
`);

const listAnnounceOutboundIds = sqlite.prepare(`
  SELECT message_id AS id FROM waha_inbound_claims
  WHERE action = 'announce_outbound'
`);

const pruneClaims = sqlite.prepare(`
  DELETE FROM waha_inbound_claims WHERE claimed_at < ?
`);

const deleteClaim = sqlite.prepare(`
  DELETE FROM waha_inbound_claims WHERE message_id = ?
`);

function pruneOldClaims() {
  pruneClaims.run(new Date(Date.now() - CLAIM_RETENTION_MS).toISOString());
}

/**
 * Claim atômico por id da mensagem WAHA.
 * Retorna true na primeira vez; false se já processamos este inbound (retry / message.any).
 * @param {string} messageId
 * @param {string} [action]
 */
export function claimInboundMessage(messageId, action = null) {
  const id = String(messageId || "").trim();
  if (!id) return false;

  return sqlite.transaction(() => {
    pruneOldClaims();
    const result = insertClaim.run(id, new Date().toISOString(), action);
    return result.changes === 1;
  })();
}

/**
 * Libera claim após falha (ex.: forward+fallback empty) para retry do webhook.
 * Não use após sucesso — evita reenvio.
 * @param {string} messageId
 */
export function releaseInboundClaim(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return false;
  const result = deleteClaim.run(id);
  return result.changes > 0;
}

/**
 * Marca id de mensagem enviada pelo fluxo announce (forward / fallback / @all)
 * para o RAG não responder a ela nem a replies nela.
 * @param {string} messageId
 */
export function rememberAnnounceOutbound(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return false;
  return sqlite.transaction(() => {
    pruneOldClaims();
    upsertAnnounceOutbound.run(id, new Date().toISOString());
    return true;
  })();
}

/**
 * @param {string} messageId
 */
export function isAnnounceOutbound(messageId) {
  const id = String(messageId || "").trim();
  if (!id) return false;
  if (selectAnnounceOutboundExact.get(id)) return true;
  const rows = listAnnounceOutboundIds.all();
  return rows.some((row) => wahaMessageIdsMatch(row.id, id));
}
