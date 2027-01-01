import type { Pool } from "pg";

export interface AuditEventInput {
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "token",
  "secret",
  "sshPrivateKey",
  "cloudflareToken",
]);

function redactMetadata(
  input: Record<string, unknown> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (REDACTED_KEYS.has(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = v;
    }
  }
  return out;
}

export class AuditService {
  private readonly retentionDays: number;

  constructor(
    private readonly pool: Pool,
    retentionDays = Number(process.env.OJIVER_AUDIT_RETENTION_DAYS ?? 3),
  ) {
    this.retentionDays = Number.isFinite(retentionDays) && retentionDays >= 1
      ? Math.floor(retentionDays)
      : 3;
  }

  async purgeExpired(): Promise<number> {
    const res = await this.pool.query(
      `DELETE FROM audit_events
       WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
      [this.retentionDays],
    );
    return res.rowCount ?? 0;
  }

  async record(event: AuditEventInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        event.actorUserId,
        event.action,
        event.resourceType,
        event.resourceId,
        JSON.stringify(redactMetadata(event.metadata)),
      ],
    );
  }

  async listRecent(limit = 50): Promise<
    Array<{
      id: string;
      actor_user_id: string | null;
      action: string;
      resource_type: string;
      resource_id: string;
      metadata: Record<string, unknown>;
      created_at: string;
    }>
  > {
    await this.purgeExpired();
    const safeLimit = Math.min(Math.max(1, limit), 200);
    const res = await this.pool.query(
      `SELECT id, actor_user_id, action, resource_type, resource_id, metadata, created_at
       FROM audit_events
       ORDER BY created_at DESC
       LIMIT $1`,
      [safeLimit],
    );
    return res.rows;
  }

  async listRecentForUser(userId: string, limit = 50): Promise<
    Array<{
      id: string;
      actor_user_id: string | null;
      action: string;
      resource_type: string;
      resource_id: string;
      metadata: Record<string, unknown>;
      created_at: string;
    }>
  > {
    await this.purgeExpired();
    const safeLimit = Math.min(Math.max(1, limit), 200);
    const res = await this.pool.query(
      `SELECT id, actor_user_id, action, resource_type, resource_id, metadata, created_at
       FROM audit_events
       WHERE actor_user_id = $1
          OR (
            resource_type = 'environment'
            AND resource_id IN (SELECT id::text FROM environments WHERE owner_user_id = $1)
          )
          OR (
            resource_type = 'project'
            AND resource_id IN (SELECT id::text FROM projects WHERE owner_user_id = $1)
          )
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, safeLimit],
    );
    return res.rows;
  }
}
