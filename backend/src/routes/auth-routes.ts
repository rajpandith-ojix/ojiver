import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { AuthService } from "../auth/auth-service.js";
import {
  createRequireAuth,
  type AppVariables,
} from "../auth/middleware.js";
import type { AuditService } from "../services/audit-service.js";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function createAuthRoutes(
  authService: AuthService,
  auditService: AuditService,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const requireAuth = createRequireAuth(authService);

  router.post("/login", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid login payload" }, 400);
    }

    const result = await authService.authenticate(
      parsed.data.email,
      parsed.data.password,
    );
    if (!result) {
      return c.json({ error: "INVALID_CREDENTIALS", message: "Invalid email or password" }, 401);
    }

    setCookie(c, "ojiver_session", result.token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });

    await auditService.record({
      actorUserId: result.user.id,
      action: "AUTH_LOGIN",
      resourceType: "user",
      resourceId: result.user.id,
    });

    return c.json({ user: result.user, token: result.token });
  });

  router.post("/logout", (c) => {
    deleteCookie(c, "ojiver_session", { path: "/" });
    return c.json({ ok: true });
  });

  router.get("/me", requireAuth, (c) => {
    return c.json({ user: c.get("user") });
  });

  return router;
}
