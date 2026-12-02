import { Router } from "express";
import { rejectPublicAccess } from "../../auth/publicAccess.js";

/** Preview OG público desligado na descontinuação. */
export function servicesOgRoutes() {
  const router = Router();
  router.get("/by-slug/:slug", rejectPublicAccess);
  router.get("/:id", rejectPublicAccess);
  return router;
}
