import { Router } from "express";
import { rejectPublicAccess } from "../../auth/publicAccess.js";

/** Preview OG público desligado na descontinuação. */
export function topicsOgRoutes() {
  const router = Router();
  router.get("/by-code/:code", rejectPublicAccess);
  router.get("/:id", rejectPublicAccess);
  return router;
}
