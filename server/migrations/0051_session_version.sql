-- Versão de sessão por usuário: bump invalida todos os JWTs emitidos antes.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
