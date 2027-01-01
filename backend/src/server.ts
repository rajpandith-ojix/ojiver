import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { createPool } from "./db/pool.js";

const port = Number(process.env.PORT ?? 4000);
const pool = createPool();

async function main() {
  await runMigrations(pool);
  const { app, authService, auditService, envService, routeService } = createApp({ pool });

  await auditService.purgeExpired().catch((err) => {
    console.warn("Initial audit cleanup skipped:", err instanceof Error ? err.message : err);
  });
  await envService.purgeExpiredEnvironments().catch((err) => {
    console.warn("Initial expired environment cleanup skipped:", err instanceof Error ? err.message : err);
  });

  const auditCleanupTimer = setInterval(() => {
    void auditService.purgeExpired().catch((err) => {
      console.warn("Periodic audit cleanup failed:", err instanceof Error ? err.message : err);
    });
  }, 60 * 60 * 1000);
  auditCleanupTimer.unref();

  const envRetentionTimer = setInterval(() => {
    void envService.purgeExpiredEnvironments().catch((err) => {
      console.warn("Periodic environment retention cleanup failed:", err instanceof Error ? err.message : err);
    });
  }, 15 * 60 * 1000);
  envRetentionTimer.unref();

  await routeService.syncCaddyRoutes().catch((err) => {
    console.warn("Initial Caddy route sync skipped:", err instanceof Error ? err.message : err);
  });

  // Optional dev-only bootstrap when explicitly enabled
  if (process.env.OJIVER_BOOTSTRAP_ADMIN_EMAIL && process.env.OJIVER_BOOTSTRAP_ADMIN_PASSWORD) {
    const existing = await pool.query(
      "SELECT id FROM users WHERE email = $1",
      [process.env.OJIVER_BOOTSTRAP_ADMIN_EMAIL.toLowerCase()],
    );
    if (existing.rowCount === 0) {
      await authService.createUser({
        displayName: "Ojiver Admin",
        email: process.env.OJIVER_BOOTSTRAP_ADMIN_EMAIL,
        password: process.env.OJIVER_BOOTSTRAP_ADMIN_PASSWORD,
        role: "ADMIN",
      });
    }
  }

  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`Ojiver backend listening on http://127.0.0.1:${info.port}`);
  });
}

main().catch((err) => {
  console.error("Failed to start Ojiver backend:", err);
  process.exit(1);
});
