export type AppConfig = {
  port: number;
  headroom: number;
  lookbackMinutes: number;
  refreshSeconds: number;
  prometheusUrl: string | null;
  dataDir: string;
  authToken: string | null;
  demoMode: boolean;
  ignoreNamespaces: string[];
  pvcAlertThresholdPct: number;
  nodeAlertThresholdPct: number;
  restartAlertThreshold: number;
  overAllocThresholdPct: number;
  retentionDays: number;
};

function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function envInt(name: string, fallback: number): number {
  return Math.trunc(envFloat(name, fallback));
}

function envList(name: string, fallback: string[]): string[] {
  const raw = process.env[name]?.trim();
  if (!raw) return [...fallback];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(): AppConfig {
  return {
    port: envInt("PORT", 8080),
    headroom: envFloat("HEADROOM", 1.3),
    lookbackMinutes: envInt("LOOKBACK_MINUTES", 60),
    refreshSeconds: envInt("REFRESH_SECONDS", 300),
    prometheusUrl: process.env.PROMETHEUS_URL?.trim() || null,
    dataDir: process.env.DATA_DIR?.trim() || "./data",
    authToken: process.env.AUTH_TOKEN?.trim() || null,
    demoMode: process.env.DEMO_MODE === "true" || process.env.DEMO_MODE === "1",
    ignoreNamespaces: envList("IGNORE_NAMESPACES", ["kube-system", "kube-public", "kube-node-lease"]),
    pvcAlertThresholdPct: envFloat("PVC_ALERT_THRESHOLD_PCT", 80),
    nodeAlertThresholdPct: envFloat("NODE_ALERT_THRESHOLD_PCT", 80),
    restartAlertThreshold: envInt("RESTART_ALERT_THRESHOLD", 3),
    overAllocThresholdPct: envFloat("OVER_ALLOC_THRESHOLD_PCT", 40),
    retentionDays: Math.max(1, envFloat("DATA_RETENTION_DAYS", 2)),
  };
}
