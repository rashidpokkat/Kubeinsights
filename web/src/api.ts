export type ResourceQuantity = {
  cpuMillicores: number;
  memoryBytes: number;
};

export type ClusterSummary = {
  provider: string;
  namespaces: number;
  ignoredNamespaces: string[];
  nodes: number;
  workloads: number;
  hpas: number;
  pods: number;
  unhealthyPods: number;
  highRestartPods: number;
  pvcs: number;
  pvcAlerts: number;
  nodeAlerts: number;
  overAllocatedWorkloads: number;
  totalRequests: ResourceQuantity;
  totalUsage: ResourceQuantity;
  totalAllocatable: ResourceQuantity;
  estimatedHourlyCostUsd: number | null;
  estimatedMonthlyCostUsd: number | null;
  potentialMonthlySavingsUsd: number;
  metricsSource: string;
  recommendations: number;
  alerts: number;
  collectedAt: string;
};

export type Workload = {
  kind: string;
  namespace: string;
  name: string;
  replicas: number;
  readyReplicas: number;
  requests: ResourceQuantity;
  limits: ResourceQuantity;
  usage: ResourceQuantity | null;
  hasHpa: boolean;
  overAllocated: boolean;
  cpuRequestUtilPct: number | null;
  memoryRequestUtilPct: number | null;
  cpuLimitUtilPct: number | null;
  memoryLimitUtilPct: number | null;
};

export type NodeInfo = {
  name: string;
  provider: string;
  instanceType: string | null;
  region: string | null;
  allocatable: ResourceQuantity;
  usage: ResourceQuantity | null;
  hourlyCostUsd: number | null;
  cpuUtilPct: number | null;
  memoryUtilPct: number | null;
  alert: boolean;
};

export type PodHealth = {
  namespace: string;
  name: string;
  nodeName: string | null;
  phase: string;
  reason: string;
  ready: boolean;
  restarts: number;
  message: string | null;
  highlighted: boolean;
  highlightReasons: string[];
};

export type PvcInfo = {
  namespace: string;
  name: string;
  capacityBytes: number;
  usedBytes: number | null;
  usagePct: number | null;
  storageClass: string | null;
  phase: string;
  alert: boolean;
};

export type Alert = {
  id: string;
  category: string;
  severity: string;
  namespace: string;
  targetKind: string;
  targetName: string;
  title: string;
  reason: string;
  highlighted: boolean;
};

export type Recommendation = {
  id: string;
  category: string;
  severity: string;
  namespace: string;
  targetKind: string;
  targetName: string;
  title: string;
  reason: string;
  confidence: string;
  current: Record<string, unknown>;
  suggested: Record<string, unknown>;
  estimatedMonthlySavingsUsd: number | null;
  kubectlSnippet: string;
  yamlPatch: string;
};

export type SnapshotMeta = {
  id: string;
  createdAt: string;
  summary: ClusterSummary;
  recommendationCount: number;
};

function authHeaders(): HeadersInit {
  const token = localStorage.getItem("kub_insights_token");
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { ...authHeaders() } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export const api = {
  summary: () => getJson<{ summary: ClusterSummary; lastError: string | null }>("/api/v1/summary"),
  namespaces: () =>
    getJson<{ items: string[]; all: string[]; ignored: string[] }>("/api/v1/namespaces"),
  workloads: (namespace?: string) =>
    getJson<{ items: Workload[] }>(
      namespace ? `/api/v1/workloads?namespace=${encodeURIComponent(namespace)}` : "/api/v1/workloads"
    ),
  nodes: () => getJson<{ items: NodeInfo[] }>("/api/v1/nodes"),
  pods: () => getJson<{ items: PodHealth[] }>("/api/v1/pods"),
  pvcs: () => getJson<{ items: PvcInfo[] }>("/api/v1/pvcs"),
  alerts: () => getJson<{ items: Alert[] }>("/api/v1/alerts"),
  recommendations: () => getJson<{ items: Recommendation[] }>("/api/v1/recommendations"),
  snapshots: () => getJson<{ items: SnapshotMeta[] }>("/api/v1/snapshots"),
  setIgnoredNamespaces: async (namespaces: string[]) => {
    const res = await fetch("/api/v1/settings/ignored-namespaces", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ namespaces }),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json() as Promise<{ items: string[] }>;
  },
  getRetention: () =>
    getJson<{ retentionDays: number; defaultDays: number }>("/api/v1/settings/retention"),
  setRetention: async (retentionDays: number) => {
    const res = await fetch("/api/v1/settings/retention", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ retentionDays }),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json() as Promise<{ retentionDays: number; defaultDays: number }>;
  },
  refresh: async () => {
    const res = await fetch("/api/v1/refresh", { method: "POST", headers: { ...authHeaders() } });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
  },
};

export function formatCpu(m: number): string {
  if (m >= 1000 && m % 1000 === 0) return `${m / 1000}`;
  return `${Math.round(m)}m`;
}

export function formatMemory(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}Gi`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)}Mi`;
  return `${Math.round(bytes / 1024)}Ki`;
}

export function utilPct(usage: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.min(100, (usage / capacity) * 100);
}
