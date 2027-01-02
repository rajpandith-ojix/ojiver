export function getApiBase(): string {
  if (process.env.NEXT_PUBLIC_API_BASE_URL) {
    return process.env.NEXT_PUBLIC_API_BASE_URL;
  }
  if (typeof window !== "undefined") {
    if (window.location.port === "3000") {
      return `http://${window.location.hostname}:4000/api/v1`;
    }
    return "/api/v1";
  }
  return "http://127.0.0.1:4000/api/v1";
}

export interface User {
  id: string;
  displayName: string;
  email: string;
  role: "ADMIN" | "DEVELOPER";
}

export interface Project {
  id: string;
  owner_user_id: string;
  name: string;
  description: string;
}

export interface Environment {
  id: string;
  slug: string;
  owner_user_id: string;
  project_id: string;
  profile_id: string;
  docker_container_name: string;
  state: string;
  requested_cpu: string;
  requested_memory_bytes: string;
  requested_storage_bytes: string;
  failure_message: string | null;
  ssh_port?: number | null;
  auto_delete_months?: number | null;
  expires_at?: string | null;
  created_at: string;
  owner_name?: string;
  owner_email?: string;
  project_name?: string;
}

export interface RemoteRoute {
  id: string;
  environment_id: string;
  hostname: string;
  path_prefix: string | null;
  target: string;
  state: string;
}

export interface TunnelStatus {
  mode: "named-tunnel" | "quick-tunnel" | "disabled";
  running: boolean;
  publicUrl: string | null;
  note: string;
}

export interface DeveloperSummary {
  id: string;
  display_name: string;
  email: string;
  role: "ADMIN" | "DEVELOPER";
  status: "ACTIVE" | "DISABLED";
  created_at: string;
  environments_count?: number;
}

export interface AdminOverview {
  usersCount: number;
  projectsCount: number;
  activeRoutesCount: number;
  environmentsByState: Record<string, number>;
  tunnel: TunnelStatus;
}

export interface AuditEvent {
  id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  created_at: string;
}

export interface HardwareResourceStatus {
  limitPercent: number;
  capacity: {
    cpuCores: number;
    memoryBytes: number;
    diskBytes: number;
  };
  limits: {
    cpuCores: number;
    memoryBytes: number;
    diskBytes: number;
  };
  usage: {
    infraCpuCores: number;
    infraMemoryBytes: number;
    infraDiskBytes: number;
    environmentsCpuCores: number;
    environmentsMemoryBytes: number;
    environmentsDiskBytes: number;
    totalCpuCores: number;
    totalMemoryBytes: number;
    totalDiskBytes: number;
  };
  percentUsed: {
    cpu: number;
    memory: number;
    disk: number;
  };
  limitReached: boolean;
  reachedResources: Array<"cpu" | "memory" | "disk">;
}

export interface DailyScheduleConfig {
  enabled: boolean;
  startTime: string;
  stopTime: string;
  keepDockerOnStop: boolean;
  updatedAt?: string;
  lastAppliedStatus?: string;
}

const TOKEN_STORAGE_KEY = "ojiver_auth_token";

function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      setStoredToken(null);
    }
    throw new Error((data as { message?: string }).message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const ojiverApi = {
  me: () => apiFetch<{ user: User }>("/auth/me"),
  login: async (email: string, password: string) => {
    const res = await apiFetch<{ user: User; token?: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (res.token) {
      setStoredToken(res.token);
    }
    return res;
  },
  logout: async () => {
    try {
      return await apiFetch<{ ok: boolean }>("/auth/logout", { method: "POST" });
    } finally {
      setStoredToken(null);
    }
  },
  listProjects: () => apiFetch<{ projects: Project[] }>("/projects"),
  createProject: (name: string, description: string) =>
    apiFetch<{ project: Project }>("/projects", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),
  listEnvironments: () => apiFetch<{ environments: Environment[] }>("/environments"),
  getEnvironment: (id: string) =>
    apiFetch<{ environment: Environment }>(`/environments/${id}`),
  requestEnvironment: (payload: {
    projectId?: string;
    name?: string;
    cpuCores: number;
    memoryMb: number;
    storageGb: number;
    sshPublicKey?: string;
    autoDeleteMonths?: number | null;
    expiresAt?: string | null;
  }) =>
    apiFetch<{ environment_id: string }>("/environments", {
      method: "POST",
      body: JSON.stringify({ ...payload, profileId: "ubuntu-24.04-dind" }),
    }),
  startEnvironment: (id: string) =>
    apiFetch<{ environment: Environment }>(`/environments/${id}/start`, { method: "POST" }),
  stopEnvironment: (id: string) =>
    apiFetch<{ environment: Environment }>(`/environments/${id}/stop`, { method: "POST" }),
  deleteEnvironment: (id: string) =>
    apiFetch<{ environment: Environment }>(`/environments/${id}`, { method: "DELETE" }),
  listRoutes: (envId: string) =>
    apiFetch<{ routes: RemoteRoute[] }>(`/environments/${envId}/routes`),
  registerRoute: (envId: string, appName: string, internalPort: number) =>
    apiFetch<{ route: RemoteRoute }>(`/environments/${envId}/routes`, {
      method: "POST",
      body: JSON.stringify({ appName, internalPort }),
    }),
  removeRoute: (routeId: string) =>
    apiFetch<{ ok: boolean }>(`/routes/${routeId}`, { method: "DELETE" }),
  tunnelStatus: () => apiFetch<{ tunnel: TunnelStatus }>("/tunnel/status"),
  listAuditEvents: () => apiFetch<{ events: AuditEvent[] }>("/audit-events"),
  adminOverview: () => apiFetch<{ overview: AdminOverview }>("/admin/overview"),
  adminDevelopers: () => apiFetch<{ developers: DeveloperSummary[] }>("/admin/developers"),
  createDeveloper: (payload: {
    displayName: string;
    email: string;
    password: string;
    role: "ADMIN" | "DEVELOPER";
  }) =>
    apiFetch<{ developer: User }>("/admin/developers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateDeveloperStatus: (userId: string, status: "ACTIVE" | "DISABLED") =>
    apiFetch<{ developer: DeveloperSummary }>(`/admin/developers/${userId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteDeveloper: (userId: string) =>
    apiFetch<{ ok: boolean }>(`/admin/developers/${userId}`, {
      method: "DELETE",
    }),
  adminEnvironments: () => apiFetch<{ environments: Environment[] }>("/admin/environments"),
  adminAuditEvents: () => apiFetch<{ events: AuditEvent[] }>("/admin/audit-events"),
  resourceStatus: () => apiFetch<{ resources: HardwareResourceStatus }>("/resources/status"),
  adminHardwareLimit: () =>
    apiFetch<{ limitPercent: number; resources: HardwareResourceStatus }>(
      "/admin/settings/hardware-limit",
    ),
  updateHardwareLimit: (limitPercent: number) =>
    apiFetch<{ limitPercent: number; resources: HardwareResourceStatus }>(
      "/admin/settings/hardware-limit",
      {
        method: "PUT",
        body: JSON.stringify({ limitPercent }),
      },
    ),
  adminDailySchedule: () =>
    apiFetch<{ schedule: DailyScheduleConfig }>("/admin/settings/daily-schedule"),
  updateDailySchedule: (payload: {
    enabled: boolean;
    startTime: string;
    stopTime: string;
    keepDockerOnStop: boolean;
  }) =>
    apiFetch<{ schedule: DailyScheduleConfig; appliedMessage: string }>(
      "/admin/settings/daily-schedule",
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),
};
