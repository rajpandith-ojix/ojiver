"use client";

import {
  Globe,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import type { TunnelStatus, User } from "../lib/api";

interface ControlPlaneHeaderProps {
  user: User;
  activeRoute: "developer" | "admin";
  refreshing: boolean;
  onRefresh: () => void;
  onLogout: () => void;
}

export function ControlPlaneHeader({
  user,
  activeRoute,
  refreshing,
  onRefresh,
  onLogout,
}: ControlPlaneHeaderProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <img
          src="/ojix-logo.png"
          alt="OJIX"
          width={76}
          height={38}
          style={{ objectFit: "contain", display: "block" }}
        />
        <div className="brand-text">
          <h1>Control Plane</h1>
          <div className="brand-sub">
            <span>{user.displayName}</span>
            <span className="role-pill">{user.role}</span>
          </div>
        </div>
      </div>
      <nav className="nav-tabs" aria-label="Primary navigation">
        <Link
          href="/developer"
          className={`btn ${activeRoute === "developer" ? "btn-active" : ""}`}
        >
          <Terminal size={15} aria-hidden="true" />
          <span>Developer Workspace</span>
        </Link>
        {user.role === "ADMIN" && (
          <Link
            href="/admin"
            className={`btn ${activeRoute === "admin" ? "btn-active" : ""}`}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Admin Console</span>
          </Link>
        )}
        <button type="button" className="btn" onClick={onRefresh}>
          <RefreshCw size={15} aria-hidden="true" />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </button>
        <button type="button" className="btn" onClick={onLogout}>
          <LogOut size={15} aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </nav>
    </header>
  );
}

export function TunnelStatusBanner({ tunnel }: { tunnel: TunnelStatus | null }) {
  return (
    <section className="panel" aria-label="Gateway and tunnel status">
      <div className="panel-header" style={{ marginBottom: 8 }}>
        <h2 className="panel-title">
          <Globe size={17} aria-hidden="true" />
          <span>Remote Gateway Status</span>
        </h2>
        {tunnel && (
          <span className={`status-badge ${tunnel.running ? "status-READY" : ""}`}>
            {tunnel.running ? "TUNNEL ACTIVE" : "TUNNEL INACTIVE"}
          </span>
        )}
      </div>
      {tunnel ? (
        <div className="actions-row" style={{ gap: 10 }}>
          {tunnel.running && tunnel.publicUrl ? (
            <a
              href={tunnel.publicUrl}
              target="_blank"
              rel="noreferrer"
              className="mono"
              style={{ color: "var(--accent)", fontSize: "0.88rem" }}
            >
              {tunnel.publicUrl}
            </a>
          ) : (
            <span className="mono" style={{ fontSize: "0.88rem" }}>
              Local gateway only (127.0.0.1:18080)
            </span>
          )}
          <span className="muted">({tunnel.note})</span>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Loading tunnel status...
        </p>
      )}
    </section>
  );
}
