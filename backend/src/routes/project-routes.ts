import { Hono } from "hono";
import type { Pool } from "pg";
import { z } from "zod";
import { canAccessOwnedResource } from "../auth/auth-service.js";
import type { AppVariables } from "../auth/middleware.js";
import type { AuditService } from "../services/audit-service.js";

const CreateProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(""),
  repositoryUrl: z.string().url().optional(),
});

const PatchProjectSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).optional(),
  repositoryUrl: z.string().url().nullable().optional(),
});

const UuidSchema = z.string().uuid();

export function createProjectRoutes(
  pool: Pool,
  auditService: AuditService,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();

  router.get("/", async (c) => {
    const user = c.get("user");
    const res =
      user.role === "ADMIN"
        ? await pool.query(
            `SELECT id, owner_user_id, name, description, repository_url, created_at, updated_at
             FROM projects ORDER BY created_at DESC LIMIT 100`,
          )
        : await pool.query(
            `SELECT id, owner_user_id, name, description, repository_url, created_at, updated_at
             FROM projects WHERE owner_user_id = $1 ORDER BY created_at DESC LIMIT 100`,
            [user.id],
          );

    return c.json({ projects: res.rows });
  });

  router.post("/", async (c) => {
    const user = c.get("user");
    const body = await c.req.json().catch(() => null);
    const parsed = CreateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid project payload" }, 400);
    }

    const res = await pool.query<{ id: string }>(
      `INSERT INTO projects (owner_user_id, name, description, repository_url)
       VALUES ($1, $2, $3, $4)
       RETURNING id, owner_user_id, name, description, repository_url, created_at, updated_at`,
      [
        user.id,
        parsed.data.name,
        parsed.data.description,
        parsed.data.repositoryUrl ?? null,
      ],
    );

    const project = res.rows[0]!;
    await auditService.record({
      actorUserId: user.id,
      action: "PROJECT_CREATED",
      resourceType: "project",
      resourceId: project.id,
      metadata: { name: parsed.data.name },
    });

    return c.json({ project }, 201);
  });

  router.get("/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!UuidSchema.safeParse(projectId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid project ID" }, 400);
    }

    const res = await pool.query<{
      id: string;
      owner_user_id: string;
      name: string;
      description: string;
      repository_url: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, owner_user_id, name, description, repository_url, created_at, updated_at
       FROM projects WHERE id = $1`,
      [projectId],
    );

    const project = res.rows[0];
    if (!project) {
      return c.json({ error: "NOT_FOUND", message: "Project not found" }, 404);
    }

    if (!canAccessOwnedResource(c.get("user"), project.owner_user_id)) {
      return c.json({ error: "FORBIDDEN", message: "Access denied" }, 403);
    }

    return c.json({ project });
  });

  router.patch("/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!UuidSchema.safeParse(projectId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid project ID" }, 400);
    }

    const existing = await pool.query<{ owner_user_id: string }>(
      "SELECT owner_user_id FROM projects WHERE id = $1",
      [projectId],
    );
    const row = existing.rows[0];
    if (!row) {
      return c.json({ error: "NOT_FOUND", message: "Project not found" }, 404);
    }

    const user = c.get("user");
    if (!canAccessOwnedResource(user, row.owner_user_id)) {
      return c.json({ error: "FORBIDDEN", message: "Access denied" }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = PatchProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid update payload" }, 400);
    }

    const updated = await pool.query(
      `UPDATE projects
       SET name = COALESCE($2, name),
           description = COALESCE($3, description),
           repository_url = CASE WHEN $4::boolean THEN $5 ELSE repository_url END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, owner_user_id, name, description, repository_url, created_at, updated_at`,
      [
        projectId,
        parsed.data.name ?? null,
        parsed.data.description ?? null,
        parsed.data.repositoryUrl !== undefined,
        parsed.data.repositoryUrl ?? null,
      ],
    );

    return c.json({ project: updated.rows[0] });
  });

  return router;
}
