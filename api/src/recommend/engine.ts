import { formatCpu, formatMemory } from "../k8s/client.js";
import { estimateMonthlySavingsFromCpuMemory } from "../cost/pricing.js";
import type {
  NodeInfo,
  Recommendation,
  TrafficHint,
  WorkloadInfo,
} from "../types.js";

function recId(parts: string[]): string {
  return parts.join(":").replace(/[^a-zA-Z0-9:._/-]/g, "-");
}

function yamlEscape(s: string): string {
  return s;
}

export function generateRecommendations(input: {
  workloads: WorkloadInfo[];
  nodes: NodeInfo[];
  headroom: number;
  clusterHourlyCost: number | null;
  traffic: TrafficHint[];
}): Recommendation[] {
  const { workloads, nodes, headroom, clusterHourlyCost, traffic } = input;
  const recs: Recommendation[] = [];

  const clusterAllocCpu = nodes.reduce((s, n) => s + n.allocatable.cpuMillicores, 0);
  const clusterAllocMem = nodes.reduce((s, n) => s + n.allocatable.memoryBytes, 0);

  for (const w of workloads) {
    // Skip system namespaces lightly — still include but lower severity later
    const perReplicaCpuReq =
      w.replicas > 0 ? w.requests.cpuMillicores / w.replicas : w.requests.cpuMillicores;
    const perReplicaMemReq =
      w.replicas > 0 ? w.requests.memoryBytes / w.replicas : w.requests.memoryBytes;

    const usageCpu = w.usage?.cpuMillicores ?? null;
    const usageMem = w.usage?.memoryBytes ?? null;
    const perReplicaCpuUsage = usageCpu != null && w.replicas > 0 ? usageCpu / w.replicas : usageCpu;
    const perReplicaMemUsage = usageMem != null && w.replicas > 0 ? usageMem / w.replicas : usageMem;

    // Missing requests
    if (perReplicaCpuReq === 0 || perReplicaMemReq === 0) {
      const suggestedCpu = Math.max(100, Math.round((perReplicaCpuUsage ?? 100) * headroom));
      const suggestedMem = Math.max(
        64 * 1024 * 1024,
        Math.round((perReplicaMemUsage ?? 128 * 1024 * 1024) * headroom)
      );
      recs.push({
        id: recId(["missing-requests", w.namespace, w.kind, w.name]),
        category: "missing-requests",
        severity: "high",
        namespace: w.namespace,
        targetKind: w.kind,
        targetName: w.name,
        title: `Set resource requests on ${w.name}`,
        reason:
          "Workload has missing CPU and/or memory requests, which hurts scheduling and bin-packing efficiency.",
        confidence: perReplicaCpuUsage != null ? "medium" : "low",
        current: {
          cpuRequest: formatCpu(perReplicaCpuReq),
          memoryRequest: formatMemory(perReplicaMemReq),
        },
        suggested: {
          cpuRequest: formatCpu(suggestedCpu),
          memoryRequest: formatMemory(suggestedMem),
        },
        estimatedMonthlySavingsUsd: null,
        kubectlSnippet: `kubectl set resources ${w.kind.toLowerCase()}/${w.name} -n ${w.namespace} --requests=cpu=${formatCpu(suggestedCpu)},memory=${formatMemory(suggestedMem)}`,
        yamlPatch: `apiVersion: apps/v1
kind: ${w.kind}
metadata:
  name: ${yamlEscape(w.name)}
  namespace: ${yamlEscape(w.namespace)}
spec:
  template:
    spec:
      containers:
        - name: ${w.containers[0]?.name ?? "app"}
          resources:
            requests:
              cpu: ${formatCpu(suggestedCpu)}
              memory: ${formatMemory(suggestedMem)}
`,
        evidence: { usagePerReplicaCpu: perReplicaCpuUsage, usagePerReplicaMemory: perReplicaMemUsage },
      });
    }

    // Rightsizing — over-requested
    if (
      perReplicaCpuUsage != null &&
      perReplicaCpuReq > 0 &&
      perReplicaCpuUsage * headroom < perReplicaCpuReq * 0.6
    ) {
      const suggestedCpu = Math.max(50, Math.round(perReplicaCpuUsage * headroom));
      const wastedCpu = (perReplicaCpuReq - suggestedCpu) * Math.max(w.replicas, 1);
      let suggestedMem = perReplicaMemReq;
      let wastedMem = 0;
      if (
        perReplicaMemUsage != null &&
        perReplicaMemReq > 0 &&
        perReplicaMemUsage * headroom < perReplicaMemReq * 0.6
      ) {
        suggestedMem = Math.max(32 * 1024 * 1024, Math.round(perReplicaMemUsage * headroom));
        wastedMem = (perReplicaMemReq - suggestedMem) * Math.max(w.replicas, 1);
      }

      const savings = estimateMonthlySavingsFromCpuMemory(
        wastedCpu,
        wastedMem,
        clusterAllocCpu,
        clusterAllocMem,
        clusterHourlyCost
      );

      recs.push({
        id: recId(["rightsizing", w.namespace, w.kind, w.name]),
        category: "rightsizing",
        severity: savings != null && savings > 50 ? "high" : "medium",
        namespace: w.namespace,
        targetKind: w.kind,
        targetName: w.name,
        title: `Rightsize requests for ${w.name}`,
        reason: `Usage is well below requests (headroom ${headroom}x). Lowering requests frees schedulable capacity and can reduce node count.`,
        confidence: "medium",
        current: {
          cpuRequest: formatCpu(perReplicaCpuReq),
          memoryRequest: formatMemory(perReplicaMemReq),
          cpuUsage: formatCpu(perReplicaCpuUsage),
          memoryUsage: perReplicaMemUsage != null ? formatMemory(perReplicaMemUsage) : null,
          replicas: w.replicas,
        },
        suggested: {
          cpuRequest: formatCpu(suggestedCpu),
          memoryRequest: formatMemory(suggestedMem),
        },
        estimatedMonthlySavingsUsd: savings,
        kubectlSnippet: `kubectl set resources ${w.kind.toLowerCase()}/${w.name} -n ${w.namespace} --requests=cpu=${formatCpu(suggestedCpu)},memory=${formatMemory(suggestedMem)}`,
        yamlPatch: `apiVersion: apps/v1
kind: ${w.kind}
metadata:
  name: ${yamlEscape(w.name)}
  namespace: ${yamlEscape(w.namespace)}
spec:
  template:
    spec:
      containers:
        - name: ${w.containers[0]?.name ?? "app"}
          resources:
            requests:
              cpu: ${formatCpu(suggestedCpu)}
              memory: ${formatMemory(suggestedMem)}
`,
        evidence: {
          headroom,
          wastedCpuMillicores: wastedCpu,
          wastedMemoryBytes: wastedMem,
        },
      });
    }

    // HPA missing for multi-replica or CPU-bound-ish workloads
    if (!w.hasHpa && w.kind === "Deployment" && w.replicas >= 1 && !w.namespace.startsWith("kube-")) {
      const cpuUtil =
        perReplicaCpuReq > 0 && perReplicaCpuUsage != null
          ? (perReplicaCpuUsage / perReplicaCpuReq) * 100
          : null;
      if (cpuUtil == null || cpuUtil > 40 || w.replicas >= 2) {
        const minR = Math.max(1, Math.min(w.replicas, 2));
        const maxR = Math.max(w.replicas * 3, 5);
        recs.push({
          id: recId(["hpa-missing", w.namespace, w.kind, w.name]),
          category: "hpa",
          severity: "medium",
          namespace: w.namespace,
          targetKind: "HorizontalPodAutoscaler",
          targetName: `${w.name}-hpa`,
          title: `Add HPA for ${w.name}`,
          reason:
            "No HorizontalPodAutoscaler found. An HPA can scale with load and keep baseline replicas lower off-peak.",
          confidence: cpuUtil != null ? "medium" : "low",
          current: { hasHpa: false, replicas: w.replicas, cpuUtilizationPct: cpuUtil },
          suggested: {
            minReplicas: minR,
            maxReplicas: maxR,
            targetCPUUtilizationPercentage: 70,
          },
          estimatedMonthlySavingsUsd: null,
          kubectlSnippet: `kubectl autoscale deployment ${w.name} -n ${w.namespace} --cpu-percent=70 --min=${minR} --max=${maxR}`,
          yamlPatch: `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ${w.name}-hpa
  namespace: ${w.namespace}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: ${w.name}
  minReplicas: ${minR}
  maxReplicas: ${maxR}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
`,
          evidence: { cpuUtilizationPct: cpuUtil },
        });
      }
    }

    // HPA bounds advice
    if (w.hpa) {
      const h = w.hpa;
      if (h.minReplicas >= 3 && (perReplicaCpuUsage == null || (perReplicaCpuReq > 0 && (perReplicaCpuUsage / perReplicaCpuReq) * 100 < 30))) {
        recs.push({
          id: recId(["hpa-min", w.namespace, h.name]),
          category: "hpa",
          severity: "medium",
          namespace: w.namespace,
          targetKind: "HorizontalPodAutoscaler",
          targetName: h.name,
          title: `Lower HPA minReplicas for ${w.name}`,
          reason: `minReplicas=${h.minReplicas} looks high relative to observed utilization. Lowering min can cut idle capacity.`,
          confidence: perReplicaCpuUsage != null ? "medium" : "low",
          current: { minReplicas: h.minReplicas, maxReplicas: h.maxReplicas, currentReplicas: h.currentReplicas },
          suggested: { minReplicas: Math.max(1, Math.floor(h.minReplicas / 2)) },
          estimatedMonthlySavingsUsd: estimateMonthlySavingsFromCpuMemory(
            perReplicaCpuReq * Math.floor(h.minReplicas / 2),
            perReplicaMemReq * Math.floor(h.minReplicas / 2),
            clusterAllocCpu,
            clusterAllocMem,
            clusterHourlyCost
          ),
          kubectlSnippet: `kubectl patch hpa ${h.name} -n ${w.namespace} --type merge -p '{"spec":{"minReplicas":${Math.max(1, Math.floor(h.minReplicas / 2))}}}'`,
          yamlPatch: `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ${h.name}
  namespace: ${w.namespace}
spec:
  minReplicas: ${Math.max(1, Math.floor(h.minReplicas / 2))}
  maxReplicas: ${h.maxReplicas}
`,
          evidence: { targetCpu: h.targetCpuUtilization },
        });
      }

      if (h.currentReplicas >= h.maxReplicas && h.maxReplicas > 0) {
        recs.push({
          id: recId(["hpa-max", w.namespace, h.name]),
          category: "hpa",
          severity: "high",
          namespace: w.namespace,
          targetKind: "HorizontalPodAutoscaler",
          targetName: h.name,
          title: `${w.name} is capped at HPA maxReplicas`,
          reason: "Current replicas sit at maxReplicas. Raise max or fix a bottleneck; otherwise latency may suffer under load.",
          confidence: "high",
          current: { maxReplicas: h.maxReplicas, currentReplicas: h.currentReplicas },
          suggested: { maxReplicas: h.maxReplicas * 2 },
          estimatedMonthlySavingsUsd: null,
          kubectlSnippet: `kubectl patch hpa ${h.name} -n ${w.namespace} --type merge -p '{"spec":{"maxReplicas":${h.maxReplicas * 2}}}'`,
          yamlPatch: `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ${h.name}
  namespace: ${w.namespace}
spec:
  maxReplicas: ${h.maxReplicas * 2}
`,
          evidence: {},
        });
      }
    }
  }

  // Node packing
  for (const n of nodes) {
    if (!n.usage) continue;
    const cpuUtil = n.allocatable.cpuMillicores > 0 ? n.usage.cpuMillicores / n.allocatable.cpuMillicores : 0;
    const memUtil = n.allocatable.memoryBytes > 0 ? n.usage.memoryBytes / n.allocatable.memoryBytes : 0;
    if (cpuUtil < 0.25 && memUtil < 0.35) {
      const savings =
        n.hourlyCostUsd != null ? Number((n.hourlyCostUsd * 730 * 0.5).toFixed(2)) : null;
      recs.push({
        id: recId(["node-underutil", n.name]),
        category: "node",
        severity: savings != null && savings > 100 ? "high" : "medium",
        namespace: "",
        targetKind: "Node",
        targetName: n.name,
        title: `Underutilized node ${n.name}`,
        reason: `Node utilization is low (CPU ${(cpuUtil * 100).toFixed(0)}%, memory ${(memUtil * 100).toFixed(0)}%). Consider consolidating workloads and draining this node.`,
        confidence: "medium",
        current: {
          instanceType: n.instanceType,
          provider: n.provider,
          cpuUtilPct: Number((cpuUtil * 100).toFixed(1)),
          memUtilPct: Number((memUtil * 100).toFixed(1)),
          hourlyCostUsd: n.hourlyCostUsd,
        },
        suggested: {
          action: "cordon-drain-consolidate",
          note: "Review pod anti-affinity and PDBs before drain. Apply manually.",
        },
        estimatedMonthlySavingsUsd: savings,
        kubectlSnippet: `# Review then:\nkubectl cordon ${n.name}\nkubectl drain ${n.name} --ignore-daemonsets --delete-emptydir-data`,
        yamlPatch: `# No YAML patch — node consolidation is an operational action.\n# Instance: ${n.instanceType ?? "unknown"} (${n.provider})\n`,
        evidence: { usage: n.usage, allocatable: n.allocatable },
      });
    }
  }

  // Traffic hints
  for (const t of traffic) {
    if (t.requestsPerSecond != null && t.requestsPerSecond < 0.1) {
      const matching = workloads.filter(
        (w) => w.namespace === t.namespace && (w.name === t.service || w.labels["app"] === t.service)
      );
      for (const w of matching) {
        if (w.replicas > 1) {
          recs.push({
            id: recId(["traffic-low", w.namespace, w.name]),
            category: "traffic",
            severity: "low",
            namespace: w.namespace,
            targetKind: w.kind,
            targetName: w.name,
            title: `Low traffic for ${w.name}`,
            reason: `Observed ~${t.requestsPerSecond.toFixed(3)} rps (${t.note}). Consider lowering baseline replicas or enabling scale-to-zero where appropriate.`,
            confidence: "low",
            current: { replicas: w.replicas, requestsPerSecond: t.requestsPerSecond },
            suggested: { replicas: 1 },
            estimatedMonthlySavingsUsd: estimateMonthlySavingsFromCpuMemory(
              (w.requests.cpuMillicores / Math.max(w.replicas, 1)) * (w.replicas - 1),
              (w.requests.memoryBytes / Math.max(w.replicas, 1)) * (w.replicas - 1),
              clusterAllocCpu,
              clusterAllocMem,
              clusterHourlyCost
            ),
            kubectlSnippet: `kubectl scale ${w.kind.toLowerCase()}/${w.name} -n ${w.namespace} --replicas=1`,
            yamlPatch: `apiVersion: apps/v1
kind: ${w.kind}
metadata:
  name: ${w.name}
  namespace: ${w.namespace}
spec:
  replicas: 1
`,
            evidence: { traffic: t },
          });
        }
      }
    }
  }

  if (traffic.length === 0) {
    recs.push({
      id: "traffic:insufficient-metrics",
      category: "traffic",
      severity: "info",
      namespace: "",
      targetKind: "Cluster",
      targetName: "traffic",
      title: "Insufficient traffic metrics",
      reason:
        "No nginx/istio Prometheus traffic metrics found. Point PROMETHEUS_URL at a Prometheus with ingress/mesh scrapes to enable traffic recommendations.",
      confidence: "low",
      current: { trafficMetrics: false },
      suggested: { action: "configure-prometheus-traffic-scrapes" },
      estimatedMonthlySavingsUsd: null,
      kubectlSnippet: "# Configure Prometheus to scrape nginx ingress or istio metrics",
      yamlPatch: "# N/A\n",
      evidence: {},
    });
  }

  const severityRank: Record<string, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
    info: 4,
  };

  return recs.sort((a, b) => {
    const s = severityRank[a.severity] - severityRank[b.severity];
    if (s !== 0) return s;
    return (b.estimatedMonthlySavingsUsd ?? 0) - (a.estimatedMonthlySavingsUsd ?? 0);
  });
}
