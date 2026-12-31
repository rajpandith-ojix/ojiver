import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { Pool } from "pg";

export type UserRole = "ADMIN" | "DEVELOPER";

export interface AuthenticatedUser {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  status: "ACTIVE" | "DISABLED";
}

export class AuthService {
  private readonly jwtSecret: Uint8Array;

  constructor(
    private readonly pool: Pool,
    secret = process.env.OJIVER_JWT_SECRET ?? "ojiver-dev-only-change-me-in-prod",
  ) {
    this.jwtSecret = new TextEncoder().encode(secret);
  }

  async createUser(input: {
    displayName: string;
    email: string;
    password: string;
    role: UserRole;
  }): Promise<AuthenticatedUser> {
    const hash = await bcrypt.hash(input.password, 10);
    const res = await this.pool.query<{
      id: string;
      display_name: string;
      email: string;
      role: UserRole;
      status: "ACTIVE" | "DISABLED";
    }>(
      `INSERT INTO users (display_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, display_name, email, role, status`,
      [input.displayName.trim(), input.email.trim().toLowerCase(), hash, input.role],
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      displayName: row.display_name,
      email: row.email,
      role: row.role,
      status: row.status,
    };
  }

  async authenticate(
    email: string,
    password: string,
  ): Promise<{ user: AuthenticatedUser; token: string } | null> {
    const res = await this.pool.query<{
      id: string;
      display_name: string;
      email: string;
      password_hash: string;
      role: UserRole;
      status: "ACTIVE" | "DISABLED";
    }>(
      `SELECT id, display_name, email, password_hash, role, status
       FROM users
       WHERE email = $1`,
      [email.trim().toLowerCase()],
    );

    const row = res.rows[0];
    if (!row || row.status !== "ACTIVE") {
      return null;
    }

    const ok = await bcrypt.compare(password, row.password_hash);
    if (!ok) {
      return null;
    }

    const user: AuthenticatedUser = {
      id: row.id,
      displayName: row.display_name,
      email: row.email,
      role: row.role,
      status: row.status,
    };

    const token = await new SignJWT({ role: user.role, email: user.email })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime("12h")
      .sign(this.jwtSecret);

    return { user, token };
  }

  async verifyToken(token: string): Promise<AuthenticatedUser | null> {
    try {
      const { payload } = await jwtVerify(token, this.jwtSecret);
      const userId = payload.sub;
      if (!userId) return null;

      const res = await this.pool.query<{
        id: string;
        display_name: string;
        email: string;
        role: UserRole;
        status: "ACTIVE" | "DISABLED";
      }>(
        `SELECT id, display_name, email, role, status
         FROM users
         WHERE id = $1`,
        [userId],
      );
      const row = res.rows[0];
      if (!row || row.status !== "ACTIVE") return null;

      return {
        id: row.id,
        displayName: row.display_name,
        email: row.email,
        role: row.role,
        status: row.status,
      };
    } catch {
      return null;
    }
  }
}

export function canAccessOwnedResource(
  actor: AuthenticatedUser,
  ownerUserId: string,
): boolean {
  return actor.role === "ADMIN" || actor.id === ownerUserId;
}
