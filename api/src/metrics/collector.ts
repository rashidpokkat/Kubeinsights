import type { K8sClients } from "../k8s/client.js";
import { parseCpu, parseMemory } from "../k8s/client.js";
import type { ResourceQuantity } from "../types.js";

export type PodMetrics = {
  namespace: string;
  name: string;
  containers: { name: string; usage: ResourceQuantity }[];
  usage: ResourceQuantity;
};

export type NodeMetrics = {
  name: string;
  usage: ResourceQuantity;
};

export type MetricsBundle = {
  source: "prometheus" | "metrics-server" | "none";
  pods: PodMetrics[];
  nodes: NodeMetrics[];
};

async function fetchMetricsServer(
  clients: K8sClients
): Promise<{ pods: PodMetrics[]; nodes: NodeMetrics[] } | null> {
  try {
    const [podRaw, nodeRaw] = await Promise.all([
      clients.custom.listClusterCustomObject({
        group: "metrics.k8s.io",
        version: "v1beta1",
        plural: "pods",
      }),
      clients.custom.listClusterCustomObject({
        group: "metrics.k8s.io",
        version: "v1beta1",
        plural: "nodes",
      }),
    ]);

    const podBody = podRaw as { items?: Array<{
      metadata?: { name?: string; namespace?: string };
      containers?: Array<{ name?: string; usage?: { cpu?: string; memory?: string } }>;
    }> };
    const nodeBody = nodeRaw as { items?: Array<{
      metadata?: { name?: string };
      usage?: { cpu?: string; memory?: string };
    }> };

    const pods: PodMetrics[] = (podBody.items ?? []).map((p) => {
      const containers = (p.containers ?? []).map((c) => ({
        name: c.name ?? "unknown",
        usage: {
          cpuMillicores: parseCpu(c.usage?.cpu),
          memoryBytes: parseMemory(c.usage?.memory),
        },
      }));
      const usage = containers.reduce(
        (acc, c) => ({
          cpuMillicores: acc.cpuMillicores + c.usage.cpuMillicores,
          memoryBytes: acc.memoryBytes + c.usage.memoryBytes,
        }),
        { cpuMillicores: 0, memoryBytes: 0 }
      );
      return {
        namespace: p.metadata?.namespace ?? "default",
        name: p.metadata?.name ?? "unknown",
        containers,
        usage,
      };
    });

    const nodes: NodeMetrics[] = (nodeBody.items ?? []).map((n) => ({
      name: n.metadata?.name ?? "unknown",
      usage: {
        cpuMillicores: parseCpu(n.usage?.cpu),
        memoryBytes: parseMemory(n.usage?.memory),
      },
    }));

    return { pods, nodes };
  } catch {
    return null;
  }
}

type PromVector = {
  status: string;
  data?: {
    resultType: string;
    result: Array<{
      metric: Record<string, string>;
      value: [number, string];
    }>;
  };
};

async function promQuery(baseUrl: string, query: string): Promise<PromVector | null> {
  try {
    const url = `${baseUrl.replace(/\/$/, "")}/api/v1/query?query=${encodeURIComponent(query)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return (await res.json()) as PromVector;
  } catch {
    return null;
  }
}

async function fetchPrometheus(prometheusUrl: string): Promise<{ pods: PodMetrics[]; nodes: NodeMetrics[] } | null> {
  const cpuPod = await promQuery(
    prometheusUrl,
    `sum by (namespace, pod, container) (rate(container_cpu_usage_seconds_total{container!="",container!="POD"}[5m])) * 1000`
  );
  const memPod = await promQuery(
    prometheusUrl,
    `sum by (namespace, pod, container) (container_memory_working_set_bytes{container!="",container!="POD"})`
  );
  const cpuNode = await promQuery(
    prometheusUrl,
    `sum by (node) (rate(container_cpu_usage_seconds_total{container!="",container!="POD"}[5m])) * 1000`
  );
  const memNode = await promQuery(
    prometheusUrl,
    `sum by (node) (container_memory_working_set_bytes{container!="",container!="POD"})`
  );

  if (!cpuPod?.data && !memPod?.data) return null;

  const podMap = new Map<string, PodMetrics>();

  for (const r of cpuPod?.data?.result ?? []) {
    const ns = r.metric.namespace ?? "default";
    const pod = r.metric.pod ?? "unknown";
    const container = r.metric.container ?? "unknown";
    const key = `${ns}/${pod}`;
    const existing = podMap.get(key) ?? {
      namespace: ns,
      name: pod,
      containers: [],
      usage: { cpuMillicores: 0, memoryBytes: 0 },
    };
    const millicores = Number(r.value[1]) || 0;
    const c = existing.containers.find((x) => x.name === container);
    if (c) c.usage.cpuMillicores = millicores;
    else existing.containers.push({ name: container, usage: { cpuMillicores: millicores, memoryBytes: 0 } });
    existing.usage.cpuMillicores += millicores;
    podMap.set(key, existing);
  }

  for (const r of memPod?.data?.result ?? []) {
    const ns = r.metric.namespace ?? "default";
    const pod = r.metric.pod ?? "unknown";
    const container = r.metric.container ?? "unknown";
    const key = `${ns}/${pod}`;
    const existing = podMap.get(key) ?? {
      namespace: ns,
      name: pod,
      containers: [],
      usage: { cpuMillicores: 0, memoryBytes: 0 },
    };
    const bytes = Number(r.value[1]) || 0;
    const c = existing.containers.find((x) => x.name === container);
    if (c) c.usage.memoryBytes = bytes;
    else existing.containers.push({ name: container, usage: { cpuMillicores: 0, memoryBytes: bytes } });
    existing.usage.memoryBytes += bytes;
    podMap.set(key, existing);
  }

  const nodeMap = new Map<string, NodeMetrics>();
  for (const r of cpuNode?.data?.result ?? []) {
    const name = r.metric.node ?? "unknown";
    const existing = nodeMap.get(name) ?? { name, usage: { cpuMillicores: 0, memoryBytes: 0 } };
    existing.usage.cpuMillicores = Number(r.value[1]) || 0;
    nodeMap.set(name, existing);
  }
  for (const r of memNode?.data?.result ?? []) {
    const name = r.metric.node ?? "unknown";
    const existing = nodeMap.get(name) ?? { name, usage: { cpuMillicores: 0, memoryBytes: 0 } };
    existing.usage.memoryBytes = Number(r.value[1]) || 0;
    nodeMap.set(name, existing);
  }

  return {
    pods: [...podMap.values()],
    nodes: [...nodeMap.values()],
  };
}

export async function collectMetrics(
  clients: K8sClients | null,
  prometheusUrl: string | null
): Promise<MetricsBundle> {
  if (prometheusUrl) {
    const prom = await fetchPrometheus(prometheusUrl);
    if (prom) return { source: "prometheus", ...prom };
  }

  if (clients) {
    const ms = await fetchMetricsServer(clients);
    if (ms) return { source: "metrics-server", ...ms };
  }

  return { source: "none", pods: [], nodes: [] };
}

export async function collectTrafficHints(
  prometheusUrl: string | null
): Promise<{ namespace: string; service: string; requestsPerSecond: number | null; note: string }[]> {
  if (!prometheusUrl) {
    return [];
  }

  // nginx ingress / istio-style metrics when present
  const queries = [
    {
      q: `sum by (namespace, service) (rate(nginx_ingress_controller_requests[5m]))`,
      note: "nginx ingress request rate",
    },
    {
      q: `sum by (destination_service_namespace, destination_service_name) (rate(istio_requests_total[5m]))`,
      note: "istio request rate",
    },
  ];

  const hints: { namespace: string; service: string; requestsPerSecond: number | null; note: string }[] = [];

  for (const { q, note } of queries) {
    const res = await promQuery(prometheusUrl, q);
    for (const r of res?.data?.result ?? []) {
      const ns =
        r.metric.namespace ||
        r.metric.destination_service_namespace ||
        "default";
      const svc =
        r.metric.service ||
        r.metric.destination_service_name ||
        "unknown";
      hints.push({
        namespace: ns,
        service: svc.replace(/\..*$/, ""),
        requestsPerSecond: Number(r.value[1]) || 0,
        note,
      });
    }
  }

  return hints;
}

export async function collectPvcUsage(
  prometheusUrl: string | null
): Promise<Map<string, number>> {
  const used = new Map<string, number>();
  if (!prometheusUrl) return used;

  // kubelet volume stats commonly exposed via kube-state-metrics / cAdvisor
  const queries = [
    `kubelet_volume_stats_used_bytes`,
    `kubelet_volume_stats_capacity_bytes`,
  ];

  const usedRes = await promQuery(prometheusUrl, queries[0]);
  for (const r of usedRes?.data?.result ?? []) {
    const ns = r.metric.namespace || r.metric.persistentvolumeclaim_namespace || "";
    const name = r.metric.persistentvolumeclaim || r.metric.pvc || "";
    if (!ns || !name) continue;
    used.set(`${ns}/${name}`, Number(r.value[1]) || 0);
  }

  // If only capacity series somehow — skip; used bytes is what we need
  if (used.size === 0) {
    const alt = await promQuery(
      prometheusUrl,
      `sum by (namespace, persistentvolumeclaim) (kubelet_volume_stats_used_bytes)`
    );
    for (const r of alt?.data?.result ?? []) {
      const ns = r.metric.namespace ?? "";
      const name = r.metric.persistentvolumeclaim ?? "";
      if (!ns || !name) continue;
      used.set(`${ns}/${name}`, Number(r.value[1]) || 0);
    }
  }

  return used;
}
