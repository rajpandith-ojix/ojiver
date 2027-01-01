"use client";

import { ExternalLink, Globe, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ojiverApi, type RemoteRoute, type TunnelStatus } from "../lib/api";
import { CopyButton } from "./CopyButton";

interface EnvironmentRoutesPanelProps {
  environmentId: string;
  environmentName?: string;
  tunnel?: TunnelStatus | null;
  embedded?: boolean;
  onError: (message: string | null) => void;
}

export function EnvironmentRoutesPanel({
  environmentId,
  environmentName,
  tunnel,
  embedded = false,
  onError,
}: EnvironmentRoutesPanelProps) {
  const [routes, setRoutes] = useState<RemoteRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [appName, setAppName] = useState("web");
  const [internalPort, setInternalPort] = useState("3000");

  const baseUrl =
    tunnel?.running && tunnel.publicUrl
      ? tunnel.publicUrl.replace(/\/$/, "")
      : "http://127.0.0.1:18080";

  const loadRoutes = useCallback(async () => {
    setLoading(true);
    onError(null);
    try {
      const res = await ojiverApi.listRoutes(environmentId);
      setRoutes(res.routes);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load routes");
    } finally {
      setLoading(false);
    }
  }, [environmentId, onError]);

  useEffect(() => {
    void loadRoutes();
  }, [loadRoutes]);

  const handleRegisterRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    try {
      await ojiverApi.registerRoute(environmentId, appName, Number(internalPort));
      await loadRoutes();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to register route");
    }
  };

  const handleRemoveRoute = async (routeId: string) => {
    if (
      !window.confirm(
        "Remove this application and its Caddy route? This will stop and delete the app inside the OS container and unpublish its URL.",
      )
    ) {
      return;
    }
    onError(null);
    try {
      await ojiverApi.removeRoute(routeId);
      await loadRoutes();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to remove route");
    }
  };

  return (
    <section className={embedded ? undefined : "panel"}>
      <div className="panel-header" style={embedded ? { marginBottom: 10 } : undefined}>
        <h2 className="panel-title">
          <Globe size={17} aria-hidden="true" />
          <span>
            Application Routes{environmentName ? ` — ${environmentName}` : ""}
          </span>
        </h2>
      </div>
      <form
        onSubmit={handleRegisterRoute}
        className="actions-row"
        style={{ marginBottom: 16 }}
      >
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="route-app">App Name</label>
          <input
            id="route-app"
            type="text"
            required
            value={appName}
            onChange={(e) => setAppName(e.target.value)}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="route-port">Internal Port</label>
          <input
            id="route-port"
            type="number"
            min="1"
            max="65535"
            required
            value={internalPort}
            onChange={(e) => setInternalPort(e.target.value)}
          />
        </div>
        <div style={{ alignSelf: "flex-end" }}>
          <button className="btn btn-primary" type="submit">
            <Plus size={15} aria-hidden="true" />
            <span>Register Route</span>
          </button>
        </div>
      </form>

      {loading ? (
        <p className="muted">Loading routes...</p>
      ) : routes.length === 0 ? (
        <p className="muted">No active HTTP routes for this environment.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Public / Gateway URL</th>
                <th>Target</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {routes.map((r) => {
                const path = r.path_prefix ?? "";
                const fullUrl = `${baseUrl}${path.endsWith("/") ? path : `${path}/`}`;
                return (
                  <tr key={r.id}>
                    <td>
                      <a
                        href={fullUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mono"
                        style={{ color: "var(--accent)", wordBreak: "break-all" }}
                      >
                        {fullUrl}
                      </a>
                    </td>
                    <td className="mono">{r.target}</td>
                    <td>
                      <div className="actions-row">
                        <a
                          href={fullUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                        >
                          <ExternalLink size={14} aria-hidden="true" />
                          <span>Open</span>
                        </a>
                        <CopyButton value={fullUrl} label="Copy URL" />
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleRemoveRoute(r.id)}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
