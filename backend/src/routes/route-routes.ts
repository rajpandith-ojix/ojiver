import { Hono } from "hono";
import { z } from "zod";
import type { AppVariables } from "../auth/middleware.js";
import { DomainError } from "../services/environment-service.js";
import type { GatewayRouteService } from "../services/gateway-route-service.js";

const RegisterRouteSchema = z.object({
  appName: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]?$/, "Invalid appName"),
  internalPort: z.number().int().min(1).max(65535),
  hostname: z.string().trim().min(1).max(255).optional(),
});

const UuidSchema = z.string().uuid();

export function createRouteRoutes(
  routeService: GatewayRouteService,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();

  router.get("/environments/:environmentId/routes", async (c) => {
    const envId = c.req.param("environmentId");
    if (!UuidSchema.safeParse(envId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    try {
      const routes = await routeService.listRoutes(c.get("user"), envId);
      return c.json({ routes });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 403);
      }
      throw err;
    }
  });

  router.post("/environments/:environmentId/routes", async (c) => {
    const envId = c.req.param("environmentId");
    if (!UuidSchema.safeParse(envId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = RegisterRouteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid route payload" }, 400);
    }

    try {
      const route = await routeService.registerRoute(c.get("user"), {
        environmentId: envId,
        appName: parsed.data.appName,
        internalPort: parsed.data.internalPort,
        ...(parsed.data.hostname ? { hostname: parsed.data.hostname } : {}),
      });
      return c.json({ route }, 201);
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 400);
      }
      throw err;
    }
  });

  router.delete("/routes/:routeId", async (c) => {
    const routeId = c.req.param("routeId");
    if (!UuidSchema.safeParse(routeId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid route ID" }, 400);
    }
    try {
      await routeService.removeRoute(c.get("user"), routeId);
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 403);
      }
      throw err;
    }
  });

  return router;
}
