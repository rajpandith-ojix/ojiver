import { describe, expect, it } from "vitest";
import { extractQuickTunnelUrl } from "../src/services/tunnel-service.js";

describe("OJ-011: TunnelService URL extraction", () => {
  it("extracts multi-label trycloudflare.com URLs from cloudflared logs", () => {
    const sampleLog = [
      "2026-12-31T12:03:45Z INF |  Your quick Tunnel has been created! Visit it at:  |",
      "2026-12-31T12:03:45Z INF |  https://lesser-hook-regulations-elevation.z1.trycloudflare.com |",
    ].join("\n");

    expect(extractQuickTunnelUrl(sampleLog)).toBe(
      "https://lesser-hook-regulations-elevation.z1.trycloudflare.com",
    );
  });

  it("returns the latest URL when cloudflared has restarted and logged multiple URLs", () => {
    const multiLog = [
      "2026-12-31T12:03:45Z INF | https://old-url.z1.trycloudflare.com |",
      "2026-12-31T12:26:46Z INF | https://new-url.trycloudflare.com |",
    ].join("\n");

    expect(extractQuickTunnelUrl(multiLog)).toBe(
      "https://new-url.trycloudflare.com",
    );
  });

  it("returns null when no quick tunnel URL is present", () => {
    expect(extractQuickTunnelUrl("starting cloudflared...")).toBeNull();
  });
});
