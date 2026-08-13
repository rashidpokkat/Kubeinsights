import * as k8s from "@kubernetes/client-node";
import type {
  CloudProvider,
  ContainerResources,
  HpaInfo,
  NodeInfo,
  PodHealth,
  PvcInfo,
  ResourceQuantity,
  WorkloadInfo,
} from "../types.js";

export type K8sClients = {
  core: k8s.CoreV1Api;
  apps: k8s.AppsV1Api;
  autoscaling: k8s.AutoscalingV2Api;
  custom: k8s.CustomObjectsApi;
  networking: k8s.NetworkingV1Api;
  kc: k8s.KubeConfig;
};

export function createK8sClients(demoMode: boolean): K8sClients | null {
  if (demoMode) return null;
  const kc = new k8s.KubeConfig();
  try {
    if (process.env.KUBECONFIG || process.env.KUBERNETES_SERVICE_HOST) {
      if (process.env.KUBERNETES_SERVICE_HOST) {
        kc.loadFromCluster();
      } else {
        kc.loadFromDefault();
      }
    } else {
      kc.loadFromDefault();
    }
  } catch {
    try {
      kc.loadFromDefault();
    } catch {
      return null;
    }
  }

  return {
    core: kc.makeApiClient(k8s.CoreV1Api),
    apps: kc.makeApiClient(k8s.AppsV1Api),
    autoscaling: kc.makeApiClient(k8s.AutoscalingV2Api),
    custom: kc.makeApiClient(k8s.CustomObjectsApi),
    networking: kc.makeApiClient(k8s.NetworkingV1Api),
    kc,
  };
}

export function parseCpu(value?: string | null): number {
  if (!value) return 0;
  const v = value.trim();
  if (v.endsWith("n")) return Number(v.slice(0, -1)) / 1_000_000;
  if (v.endsWith("u")) return Number(v.slice(0, -1)) / 1_000;
  if (v.endsWith("m")) return Number(v.slice(0, -1));
  return Number(v) * 1000;
}

export function parseMemory(value?: string | null): number {
  if (!value) return 0;
  const v = value.trim();
  const units: Record<string, number> = {
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    K: 1000,
    M: 1000 ** 2,
    G: 1000 ** 3,
    T: 1000 ** 4,
  };
  for (const [suffix, mult] of Object.entries(units)) {
    if (v.endsWith(suffix)) {
      return Number(v.slice(0, -suffix.length)) * mult;
    }
  }
  return Number(v);
}

export function formatCpu(millicores: number): string {
  if (millicores >= 1000 && millicores % 1000 === 0) return `${millicores / 1000}`;
  return `${Math.round(millicores)}m`;
}

export function formatMemory(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes % 1024 ** 3 === 0 ? 0 : 1)}Gi`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)}Mi`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}Ki`;
  return `${Math.round(bytes)}`;
}

export function emptyResources(): ResourceQuantity {
  return { cpuMillicores: 0, memoryBytes: 0 };
}

export function addResources(a: ResourceQuantity, b: ResourceQuantity): ResourceQuantity {
  return {
    cpuMillicores: a.cpuMillicores + b.cpuMillicores,
    memoryBytes: a.memoryBytes + b.memoryBytes,
  };
}

export function detectProvider(labels: Record<string, string>): CloudProvider {
  const keys = Object.keys(labels).join(",");
  if (
    labels["eks.amazonaws.com/nodegroup"] ||
    labels["alpha.eksctl.io/nodegroup-name"] ||
    keys.includes("amazonaws.com") ||
    labels["topology.kubernetes.io/region"]?.startsWith("us-") ||
    labels["failure-domain.beta.kubernetes.io/region"]?.match(/^[a-z]{2}-[a-z]+-\d$/)
  ) {
    if (labels["cloud.google.com/gke-nodepool"]) return "gcp";
    if (labels["kubernetes.azure.com/agentpool"] || labels["kubernetes.azure.com/cluster"]) return "azure";
    if (
      labels["eks.amazonaws.com/nodegroup"] ||
      labels["alpha.eksctl.io/nodegroup-name"] ||
      labels["node.kubernetes.io/instance-type"]?.startsWith("m") ||
      labels["node.kubernetes.io/instance-type"]?.startsWith("t") ||
      labels["node.kubernetes.io/instance-type"]?.startsWith("c") ||
      labels["node.kubernetes.io/instance-type"]?.startsWith("r")
    ) {
      // Prefer explicit cloud markers
    }
  }
  if (labels["cloud.google.com/gke-nodepool"] || labels["cloud.google.com/gke-os-distribution"]) return "gcp";
  if (labels["kubernetes.azure.com/agentpool"] || labels["kubernetes.azure.com/cluster"]) return "azure";
  if (labels["eks.amazonaws.com/nodegroup"] || labels["alpha.eksctl.io/nodegroup-name"]) return "aws";

  const providerId = labels["node.kubernetes.io/instance-type"] || "";
  if (providerId.match(/^(n|e|c|m|a|t)\d/)) {
    // ambiguous; use topology
  }
  if (labels["topology.gke.io/zone"] || labels["cloud.google.com/machine-family"]) return "gcp";
  if (labels["topology.disk.csi.azure.com/zone"]) return "azure";
  if (labels["eks.amazonaws.com/capacityType"]) return "aws";

  // Heuristic from instance type naming
  const it = labels["node.kubernetes.io/instance-type"] || labels["beta.kubernetes.io/instance-type"] || "";
  if (/^(t|m|c|r|i|g|p|a|x)\d/.test(it) && it.includes(".")) return "aws";
  if (/^(e2|n2|n1|c2|c3|m1|m2|m3|a2|g2|t2d)/.test(it)) return "gcp";
  if (/^(Standard_|D|E|F|B)\d/.test(it) || it.startsWith("Standard_")) return "azure";

  return "unknown";
}

function resourceFromContainer(
  req?: Record<string, string>,
  lim?: Record<string, string>
): { requests: ResourceQuantity; limits: ResourceQuantity } {
  return {
    requests: {
      cpuMillicores: parseCpu(req?.cpu),
      memoryBytes: parseMemory(req?.memory),
    },
    limits: {
      cpuMillicores: parseCpu(lim?.cpu),
      memoryBytes: parseMemory(lim?.memory),
    },
  };
}

export async function listNamespaces(clients: K8sClients): Promise<string[]> {
  const res = await clients.core.listNamespace();
  return (res.items ?? [])
    .map((n) => n.metadata?.name)
    .filter((n): n is string => Boolean(n));
}

export async function listNodes(clients: K8sClients): Promise<NodeInfo[]> {
  const res = await clients.core.listNode();
  return (res.items ?? []).map((node) => {
    const labels = node.metadata?.labels ?? {};
    const capacity = node.status?.capacity ?? {};
    const allocatable = node.status?.allocatable ?? {};
    return {
      name: node.metadata?.name ?? "unknown",
      provider: detectProvider(labels),
      instanceType:
        labels["node.kubernetes.io/instance-type"] ||
        labels["beta.kubernetes.io/instance-type"] ||
        null,
      region:
        labels["topology.kubernetes.io/region"] ||
        labels["failure-domain.beta.kubernetes.io/region"] ||
        null,
      zone:
        labels["topology.kubernetes.io/zone"] ||
        labels["failure-domain.beta.kubernetes.io/zone"] ||
        null,
      capacity: {
        cpuMillicores: parseCpu(capacity.cpu),
        memoryBytes: parseMemory(capacity.memory),
      },
      allocatable: {
        cpuMillicores: parseCpu(allocatable.cpu),
        memoryBytes: parseMemory(allocatable.memory),
      },
      usage: null,
      labels,
      hourlyCostUsd: null,
      cpuUtilPct: null,
      memoryUtilPct: null,
      alert: false,
    };
  });
}

export async function listHpas(clients: K8sClients): Promise<HpaInfo[]> {
  try {
    const res = await clients.autoscaling.listHorizontalPodAutoscalerForAllNamespaces();
    return (res.items ?? []).map((hpa) => {
      const metrics = hpa.spec?.metrics ?? [];
      let targetCpu: number | null = null;
      let targetMem: number | null = null;
      for (const m of metrics) {
        if (m.type === "Resource" && m.resource?.name === "cpu") {
          targetCpu = m.resource.target?.averageUtilization ?? null;
        }
        if (m.type === "Resource" && m.resource?.name === "memory") {
          targetMem = m.resource.target?.averageUtilization ?? null;
        }
      }
      return {
        name: hpa.metadata?.name ?? "unknown",
        namespace: hpa.metadata?.namespace ?? "default",
        minReplicas: hpa.spec?.minReplicas ?? 1,
        maxReplicas: hpa.spec?.maxReplicas ?? 1,
        currentReplicas: hpa.status?.currentReplicas ?? 0,
        targetCpuUtilization: targetCpu,
        targetMemoryUtilization: targetMem,
      };
    });
  } catch {
    return [];
  }
}

function containersFromPodSpec(spec?: k8s.V1PodSpec): ContainerResources[] {
  return (spec?.containers ?? []).map((c) => {
    const r = resourceFromContainer(c.resources?.requests as Record<string, string> | undefined, c.resources?.limits as Record<string, string> | undefined);
    return {
      name: c.name,
      requests: r.requests,
      limits: r.limits,
      usage: null,
    };
  });
}

function sumContainers(containers: ContainerResources[]): {
  requests: ResourceQuantity;
  limits: ResourceQuantity;
} {
  return containers.reduce(
    (acc, c) => ({
      requests: addResources(acc.requests, c.requests),
      limits: addResources(acc.limits, c.limits),
    }),
    { requests: emptyResources(), limits: emptyResources() }
  );
}

export async function listWorkloads(clients: K8sClients, _hpas: HpaInfo[]): Promise<WorkloadInfo[]> {
  const workloads: WorkloadInfo[] = [];

  const [deps, sts] = await Promise.all([
    clients.apps.listDeploymentForAllNamespaces(),
    clients.apps.listStatefulSetForAllNamespaces(),
  ]);

  // Build HPA map by scale target
  let hpaTargets = new Map<string, HpaInfo>();
  try {
    const raw = await clients.autoscaling.listHorizontalPodAutoscalerForAllNamespaces();
    for (const hpa of raw.items ?? []) {
      const ref = hpa.spec?.scaleTargetRef;
      if (!ref?.name || !hpa.metadata?.namespace) continue;
      const key = `${hpa.metadata.namespace}/${ref.kind}/${ref.name}`;
      const info: HpaInfo = {
        name: hpa.metadata.name ?? "unknown",
        namespace: hpa.metadata.namespace,
        minReplicas: hpa.spec?.minReplicas ?? 1,
        maxReplicas: hpa.spec?.maxReplicas ?? 1,
        currentReplicas: hpa.status?.currentReplicas ?? 0,
        targetCpuUtilization:
          hpa.spec?.metrics?.find((m) => m.resource?.name === "cpu")?.resource?.target
            ?.averageUtilization ?? null,
        targetMemoryUtilization:
          hpa.spec?.metrics?.find((m) => m.resource?.name === "memory")?.resource?.target
            ?.averageUtilization ?? null,
      };
      hpaTargets.set(key, info);
    }
  } catch {
    hpaTargets = new Map();
  }

  for (const d of deps.items ?? []) {
    const ns = d.metadata?.namespace ?? "default";
    const name = d.metadata?.name ?? "unknown";
    const containers = containersFromPodSpec(d.spec?.template?.spec);
    const sums = sumContainers(containers);
    const replicas = d.spec?.replicas ?? 0;
    const hpa = hpaTargets.get(`${ns}/Deployment/${name}`) ?? null;
    workloads.push({
      kind: "Deployment",
      namespace: ns,
      name,
      replicas,
      readyReplicas: d.status?.readyReplicas ?? 0,
      containers,
      requests: {
        cpuMillicores: sums.requests.cpuMillicores * Math.max(replicas, 1),
        memoryBytes: sums.requests.memoryBytes * Math.max(replicas, 1),
      },
      limits: {
        cpuMillicores: sums.limits.cpuMillicores * Math.max(replicas, 1),
        memoryBytes: sums.limits.memoryBytes * Math.max(replicas, 1),
      },
      usage: null,
      hasHpa: Boolean(hpa),
      hpa,
      labels: d.metadata?.labels ?? {},
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    });
  }

  for (const s of sts.items ?? []) {
    const ns = s.metadata?.namespace ?? "default";
    const name = s.metadata?.name ?? "unknown";
    const containers = containersFromPodSpec(s.spec?.template?.spec);
    const sums = sumContainers(containers);
    const replicas = s.spec?.replicas ?? 0;
    const hpa = hpaTargets.get(`${ns}/StatefulSet/${name}`) ?? null;
    workloads.push({
      kind: "StatefulSet",
      namespace: ns,
      name,
      replicas,
      readyReplicas: s.status?.readyReplicas ?? 0,
      containers,
      requests: {
        cpuMillicores: sums.requests.cpuMillicores * Math.max(replicas, 1),
        memoryBytes: sums.requests.memoryBytes * Math.max(replicas, 1),
      },
      limits: {
        cpuMillicores: sums.limits.cpuMillicores * Math.max(replicas, 1),
        memoryBytes: sums.limits.memoryBytes * Math.max(replicas, 1),
      },
      usage: null,
      hasHpa: Boolean(hpa),
      hpa,
      labels: s.metadata?.labels ?? {},
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    });
  }

  return workloads;
}

export async function listServices(clients: K8sClients): Promise<{ namespace: string; name: string; type: string }[]> {
  const res = await clients.core.listServiceForAllNamespaces();
  return (res.items ?? []).map((s) => ({
    namespace: s.metadata?.namespace ?? "default",
    name: s.metadata?.name ?? "unknown",
    type: s.spec?.type ?? "ClusterIP",
  }));
}

function containerWaitingReason(pod: k8s.V1Pod): string | null {
  for (const cs of pod.status?.containerStatuses ?? []) {
    const reason = cs.state?.waiting?.reason;
    if (reason) return reason;
  }
  for (const cs of pod.status?.initContainerStatuses ?? []) {
    const reason = cs.state?.waiting?.reason;
    if (reason) return reason;
  }
  return null;
}

function containerTerminatedReason(pod: k8s.V1Pod): string | null {
  for (const cs of pod.status?.containerStatuses ?? []) {
    const reason = cs.state?.terminated?.reason;
    if (reason && reason !== "Completed") return reason;
  }
  return null;
}

export async function listPodHealth(clients: K8sClients): Promise<PodHealth[]> {
  const res = await clients.core.listPodForAllNamespaces();
  return (res.items ?? []).map((pod) => {
    const waiting = containerWaitingReason(pod);
    const terminated = containerTerminatedReason(pod);
    const phase = pod.status?.phase ?? "Unknown";
    const reason =
      waiting ||
      terminated ||
      pod.status?.reason ||
      phase;
    const restarts = (pod.status?.containerStatuses ?? []).reduce(
      (sum, cs) => sum + (cs.restartCount ?? 0),
      0
    );
    const ready = (pod.status?.conditions ?? []).some(
      (c) => c.type === "Ready" && c.status === "True"
    );
    const failureReasons = new Set([
      "Pending",
      "Failed",
      "CrashLoopBackOff",
      "ImagePullBackOff",
      "ErrImagePull",
      "Error",
      "OOMKilled",
      "Evicted",
      "CreateContainerConfigError",
      "InvalidImageName",
      "RunContainerError",
    ]);
    const highlightReasons: string[] = [];
    if (failureReasons.has(reason) || phase === "Failed" || phase === "Pending") {
      highlightReasons.push(String(reason));
    }
    if (!ready && phase === "Running" && waiting) {
      highlightReasons.push(waiting);
    }

    return {
      namespace: pod.metadata?.namespace ?? "default",
      name: pod.metadata?.name ?? "unknown",
      nodeName: pod.spec?.nodeName ?? null,
      phase,
      reason,
      ready,
      restarts,
      message:
        pod.status?.message ||
        pod.status?.containerStatuses?.find((c) => c.state?.waiting?.message)?.state?.waiting
          ?.message ||
        null,
      highlighted: highlightReasons.length > 0,
      highlightReasons,
    };
  });
}

export async function listPvcs(clients: K8sClients): Promise<PvcInfo[]> {
  const res = await clients.core.listPersistentVolumeClaimForAllNamespaces();
  return (res.items ?? []).map((pvc) => {
    const capacity = parseMemory(pvc.status?.capacity?.storage || pvc.spec?.resources?.requests?.storage);
    return {
      namespace: pvc.metadata?.namespace ?? "default",
      name: pvc.metadata?.name ?? "unknown",
      capacityBytes: capacity,
      usedBytes: null,
      usagePct: null,
      storageClass: pvc.spec?.storageClassName ?? null,
      phase: pvc.status?.phase ?? "Unknown",
      alert: false,
    };
  });
}
