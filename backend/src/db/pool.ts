import { Pool, type PoolConfig } from "pg";

export function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ??
    "postgresql://ojiver:ojiver_dev_password@127.0.0.1:15432/ojiver"
  );
}

export function createPool(config?: PoolConfig): Pool {
  return new Pool({
    connectionString: getDatabaseUrl(),
    max: 10,
    ...config,
  });
}
