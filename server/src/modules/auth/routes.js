import { Router } from "express";
import { z } from "zod";
import { sqlite } from "../../db/client.js";
import { verifyPassword } from "../../auth/password.js";
import { requireAuth, requireApproved } from "../../auth/guards.js";
import { toPublicUser } from "../../auth/publicUser.js";
import { rejectPublicAccess } from "../../auth/publicAccess.js";
import {
  establishSession,
  confirmTotpSetup,
  verifyTotpLogin,
  startTotpSetupForUser,
  confirmTotpSetupForUser,
} from "../../auth/twoFactor.js";
import {
  listUserRoles,
  roleRequires2fa,
  setActiveRole,
} from "../../auth/roles.js";
import { recordAudit } from "../audit/service.js";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const totpSchema = z.object({
  token: z.string().min(1),
  code: z.string().trim().min(6).max(6),
});

const meUpdateSchema = z.object({
  whatsapp: z.string().trim().max(30).nullable().optional(),
  whatsappVisible: z.boolean().optional(),
});

const activeRoleSchema = z.object({
  role: z.enum(["admin", "sindico", "conselheiro", "morador"]),
});

const totpCodeSchema = z.object({
  code: z.string().trim().min(6).max(6),
});

const getUserByEmail = sqlite.prepare("SELECT * FROM users WHERE email = ?");
const updateMe = sqlite.prepare(
  "UPDATE users SET whatsapp = @whatsapp, whatsapp_visible = @whatsapp_visible WHERE id = @id",
);
const getFamilyMemberByApartment = sqlite.prepare(
  "SELECT id, name, email FROM users WHERE apartment_id = ? AND household_role = 'family'",
);

export { toPublicUser };

export function authRoutes() {
  const router = Router();

  // Cadastro / recuperação / convite familiar: desligados na descontinuação pública.
  router.post("/register", rejectPublicAccess);
  router.post("/forgot-password", rejectPublicAccess);
  router.post("/reset-password", rejectPublicAccess);
  router.post("/family-member", rejectPublicAccess);

  router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Informe e-mail e senha." });
    }
    const { email, password } = parsed.data;

    const user = getUserByEmail.get(email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ message: "E-mail ou senha incorretos." });
    }

    recordAudit({ actorUserId: user.id, actorName: user.name, action: "auth.login", entityType: "user", entityId: user.id });
    res.json(await establishSession(user));
  });

  router.post("/2fa/setup/confirm", (req, res) => {
    const parsed = totpSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Informe o código de 6 dígitos." });

    const result = confirmTotpSetup(parsed.data.token, parsed.data.code);
    if (result.error) return res.status(400).json({ message: result.error });

    recordAudit({
      actorUserId: result.user.id,
      actorName: result.user.name,
      action: "auth.2fa_enabled",
      entityType: "user",
      entityId: result.user.id,
    });
    res.json({ status: "ok", user: result.user, token: result.token });
  });

  router.post("/2fa/verify", (req, res) => {
    const parsed = totpSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Informe o código de 6 dígitos." });

    const result = verifyTotpLogin(parsed.data.token, parsed.data.code);
    if (result.error) return res.status(400).json({ message: result.error });

    res.json({ status: "ok", user: result.user, token: result.token });
  });

  // Sessão é um JWT stateless (sem cookie pra limpar) — o front só precisa esquecer o token
  // guardado localmente. Endpoint mantido por compatibilidade.
  router.post("/logout", (_req, res) => {
    res.status(204).end();
  });

  router.get("/me", requireAuth, (req, res) => {
    res.json({ user: toPublicUser(req.user) });
  });

  router.patch("/me", requireAuth, (req, res) => {
    const parsed = meUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Dados inválidos." });

    const whatsapp = parsed.data.whatsapp !== undefined ? parsed.data.whatsapp : req.user.whatsapp;
    const whatsappVisible =
      parsed.data.whatsappVisible !== undefined ? parsed.data.whatsappVisible : Boolean(req.user.whatsapp_visible);

    updateMe.run({ id: req.user.id, whatsapp: whatsapp || null, whatsapp_visible: whatsappVisible ? 1 : 0 });
    res.json({
      user: toPublicUser({ ...req.user, whatsapp: whatsapp || null, whatsapp_visible: whatsappVisible ? 1 : 0 }),
    });
  });

  router.get("/family-member", requireAuth, requireApproved, (req, res) => {
    if (req.user.household_role !== "owner" || !req.user.apartment_id) {
      return res.json({ familyMember: null });
    }
    res.json({ familyMember: getFamilyMemberByApartment.get(req.user.apartment_id) ?? null });
  });

  // Troca o modo/visão ativa entre os cargos que o usuário já possui.
  router.post("/active-role", requireAuth, (req, res) => {
    const parsed = activeRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Cargo inválido." });
    }

    const roles = listUserRoles(req.user.id);
    if (!roles.includes(parsed.data.role)) {
      return res.status(400).json({ message: "Você não possui este cargo." });
    }

    if (roleRequires2fa(parsed.data.role) && !req.user.totp_enabled) {
      return res.status(403).json({
        code: "totp_required",
        message: "Configure a autenticação em duas etapas antes de usar este cargo.",
      });
    }

    const result = setActiveRole(req.user.id, parsed.data.role);
    if (result.error) return res.status(400).json({ message: result.error });

    const fresh = { ...req.user, role: result.activeRole, roles: result.roles };
    recordAudit({
      actorUserId: req.user.id,
      actorName: req.user.name,
      action: "auth.active_role_change",
      entityType: "user",
      entityId: req.user.id,
      details: { from: req.user.role, to: result.activeRole },
    });
    res.json({ user: toPublicUser(fresh) });
  });

  // Setup de 2FA com sessão já autenticada (promoção pós-login ou cargo privilegiado novo).
  router.post("/2fa/setup/start", requireAuth, async (req, res) => {
    const roles = listUserRoles(req.user.id);
    if (!roles.some(roleRequires2fa)) {
      return res.status(400).json({
        message: "2FA é obrigatório para conselheiro, síndico e administrador.",
      });
    }

    const result = await startTotpSetupForUser(req.user);
    if (result.error) return res.status(400).json({ message: result.error });
    res.json(result);
  });

  router.post("/2fa/setup/confirm-session", requireAuth, (req, res) => {
    const parsed = totpCodeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Informe o código de 6 dígitos." });

    const result = confirmTotpSetupForUser(req.user, parsed.data.code);
    if (result.error) return res.status(400).json({ message: result.error });

    recordAudit({
      actorUserId: result.user.id,
      actorName: result.user.name,
      action: "auth.2fa_enabled",
      entityType: "user",
      entityId: result.user.id,
    });
    res.json({ user: result.user });
  });

  return router;
}
