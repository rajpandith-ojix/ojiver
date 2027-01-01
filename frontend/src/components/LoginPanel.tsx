"use client";

import { AlertCircle, LogIn } from "lucide-react";
import { useState } from "react";
import { ojiverApi, type User } from "../lib/api";

interface LoginPanelProps {
  title?: string;
  subtitle?: string;
  onSuccess: (user: User) => void | Promise<void>;
}

export function LoginPanel({
  title = "Ojiver Sign In",
  subtitle = "Sign in with credentials created by your Ojiver administrator.",
  onSuccess,
}: LoginPanelProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await ojiverApi.login(email, password);
      setPassword("");
      await onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="shell" style={{ maxWidth: 440, marginTop: 48 }}>
      <div className="panel" style={{ borderTop: "3px solid var(--accent-bar)" }}>
        <div style={{ marginBottom: 14 }}>
          <img
            src="/ojix-logo.png"
            alt="OJIX"
            width={92}
            height={46}
            style={{ objectFit: "contain", display: "block", marginBottom: 10 }}
          />
          <h1 style={{ margin: 0, fontSize: "1.25rem" }}>{title}</h1>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          {subtitle}
        </p>
        {error && (
          <div className="error-banner" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="username"
              placeholder="email@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={pending}
            style={{ width: "100%" }}
          >
            <LogIn size={16} aria-hidden="true" />
            <span>{pending ? "Signing in..." : "Sign in"}</span>
          </button>
        </form>
      </div>
    </main>
  );
}
