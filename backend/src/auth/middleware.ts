import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { AuthService, AuthenticatedUser } from "./auth-service.js";

export type AppVariables = {
  user: AuthenticatedUser;
};

export function createRequireAuth(
  authService: AuthService,
): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const authHeader = c.req.header("authorization");
    const bearer = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : undefined;
    const cookieToken = getCookie(c, "ojiver_session");
    const token = bearer || cookieToken;

    if (!token) {
      return c.json({ error: "UNAUTHORIZED", message: "Authentication required" }, 401);
    }

    const user = await authService.verifyToken(token);
    if (!user) {
      return c.json({ error: "UNAUTHORIZED", message: "Invalid or expired session" }, 401);
    }

    c.set("user", user);
    await next();
  };
}

export const requireAdmin: MiddlewareHandler<{ Variables: AppVariables }> = async (
  c,
  next,
) => {
  const user = c.get("user");
  if (user.role !== "ADMIN") {
    return c.json({ error: "FORBIDDEN", message: "Administrator role required" }, 403);
  }
  await next();
};
