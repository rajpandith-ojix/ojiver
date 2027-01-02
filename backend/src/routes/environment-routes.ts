import { Hono } from "hono";
import { z } from "zod";
import type { AppVariables } from "../auth/middleware.js";
import { DomainError, EnvironmentService } from "../services/environment-service.js";

const ContainerNameSchema = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/,
      "Environment name must be 3-42 lowercase letters, numbers, or hyphens",
    )
    .optional(),
);

const RequestEnvironmentSchema = z.object({
  projectId: z.string().uuid().optional(),
  profileId: z.enum(["ubuntu-24.04-dind"]).default("ubuntu-24.04-dind"),
  name: ContainerNameSchema,
  cpuCores: z.number().min(0.25).max(1024).default(1),
  memoryMb: z.number().int().min(256).max(1048576).default(1024),
  storageGb: z.number().int().min(1).max(10240).default(10),
  sshPublicKey: z.string().optional(),
  autoDeleteMonths: z.number().int().min(1).max(120).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const ExecEnvironmentSchema = z.object({
  command: z.string().trim().min(1).max(16384),
  timeoutMs: z.number().int().min(1000).max(300000).default(60000),
});

const UuidSchema = z.string().uuid();

export function createEnvironmentRoutes(
  envService: EnvironmentService,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();

  router.get("/", async (c) => {
    const environments = await envService.listEnvironments(c.get("user"));
    return c.json({ environments });
  });

  router.post("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = RequestEnvironmentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid environment request",
        },
        400,
      );
    }

    try {
      const { environment, operationId } = await envService.requestEnvironment(
        c.get("user"),
        {
          ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}),
          profileId: parsed.data.profileId,
          ...(parsed.data.name ? { name: parsed.data.name } : {}),
          cpuCores: parsed.data.cpuCores,
          memoryMb: parsed.data.memoryMb,
          storageGb: parsed.data.storageGb,
          ...(parsed.data.sshPublicKey ? { sshPublicKey: parsed.data.sshPublicKey } : {}),
          ...(parsed.data.autoDeleteMonths !== undefined
            ? { autoDeleteMonths: parsed.data.autoDeleteMonths }
            : {}),
          ...(parsed.data.expiresAt !== undefined
            ? { expiresAt: parsed.data.expiresAt }
            : {}),
        },
      );

      // Kick off provisioning asynchronously
      void envService
        .provisionEnvironment(environment.id, parsed.data.sshPublicKey)
        .catch(() => undefined);

      return c.json(
        {
          environment_id: environment.id,
          operation_id: operationId,
          state: "PROVISIONING",
          environment,
        },
        202,
      );
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 400);
      }
      throw err;
    }
  });

  router.get("/:environmentId", async (c) => {
    const id = c.req.param("environmentId");
    if (!UuidSchema.safeParse(id).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    try {
      const environment = await envService.getEnvironment(c.get("user"), id);
      return c.json({ environment });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 404);
      }
      throw err;
    }
  });

  router.post("/:environmentId/start", async (c) => {
    const id = c.req.param("environmentId");
    if (!UuidSchema.safeParse(id).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    try {
      const env = await envService.getEnvironment(c.get("user"), id);
      const updated = await envService.provisionEnvironment(env.id);
      return c.json({ environment: updated });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 409);
      }
      throw err;
    }
  });

  router.post("/:environmentId/stop", async (c) => {
    const id = c.req.param("environmentId");
    if (!UuidSchema.safeParse(id).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    try {
      const updated = await envService.stopEnvironment(c.get("user"), id);
      return c.json({ environment: updated });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 409);
      }
      throw err;
    }
  });

  router.delete("/:environmentId", async (c) => {
    const id = c.req.param("environmentId");
    if (!UuidSchema.safeParse(id).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }
    try {
      const updated = await envService.deleteEnvironment(c.get("user"), id);
      return c.json({ environment: updated });
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode as 409);
      }
      throw err;
    }
  });

  router.post("/:environmentId/exec", async (c) => {
    const id = c.req.param("environmentId");
    if (!UuidSchema.safeParse(id).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid environment ID" }, 400);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = ExecEnvironmentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: "VALIDATION_ERROR", message: "Invalid exec command payload" },
        400,
      );
    }

    try {
      const result = await envService.execInEnvironment(c.get("user"), id, {
        command: parsed.data.command,
        timeoutMs: parsed.data.timeoutMs,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof DomainError) {
        return c.json(
          { error: err.code, message: err.message },
          err.statusCode as 404 | 403 | 409 | 504,
        );
      }
      throw err;
    }
  });

  return router;
}
