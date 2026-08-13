import { formatCpu, formatMemory } from "../k8s/client.js";
import type {
  Alert,
  NodeInfo,
  PodHealth,
  PvcInfo,
  Recommendation,
  WorkloadInfo,
} from "../types.js";

export type Thresholds = {
  pvcAlertThresholdPct: number;
  nodeAlertThresholdPct: number;
  restartAlertThreshold: number;
  overAllocThresholdPct: number;
  headroom: number;
};

function util(usage: number | null | undefined, capacity: number): number | null {
  if (usage == null || capacity <= 0) return null;
  return (usage / capacity) * 100;
}

export function enrichWorkloads(
  workloads: WorkloadInfo[],
  overAllocThresholdPct: number
): WorkloadInfo[] {
  return workloads.map((w) => {
    const cpuReq = util(w.usage?.cpuMillicores, w.requests.cpuMillicores);
    const memReq = util(w.usage?.memoryBytes, w.requests.memoryBytes);
    const cpuLim = util(w.usage?.cpuMillicores, w.limits.cpuMillicores);
    const memLim = util(w.usage?.memoryBytes, w.limits.memoryBytes);
    const overAllocated =
      (cpuReq != null && cpuReq < overAllocThresholdPct && w.requests.cpuMillicores > 0) ||
      (memReq != null && memReq < overAllocThresholdPct && w.requests.memoryBytes > 0) ||
      (cpuLim != null && cpuLim < overAllocThresholdPct && w.limits.cpuMillicores > 0) ||
      (memLim != null && memLim < overAllocThresholdPct && w.limits.memoryBytes > 0);
    return {
      ...w,
      cpuRequestUtilPct: cpuReq != null ? Number(cpuReq.toFixed(1)) : null,
      memoryRequestUtilPct: memReq != null ? Number(memReq.toFixed(1)) : null,
      cpuLimitUtilPct: cpuLim != null ? Number(cpuLim.toFixed(1)) : null,
      memoryLimitUtilPct: memLim != null ? Number(memLim.toFixed(1)) : null,
      overAllocated,
    };
  });
}

export function enrichNodes(nodes: NodeInfo[], nodeAlertThresholdPct: number): NodeInfo[] {
  return nodes.map((n) => {
    const cpuUtilPct = util(n.usage?.cpuMillicores, n.allocatable.cpuMillicores);
    const memoryUtilPct = util(n.usage?.memoryBytes, n.allocatable.memoryBytes);
    const alert =
      (cpuUtilPct != null && cpuUtilPct >= nodeAlertThresholdPct) ||
      (memoryUtilPct != null && memoryUtilPct >= nodeAlertThresholdPct);
    return {
      ...n,
      cpuUtilPct: cpuUtilPct != null ? Number(cpuUtilPct.toFixed(1)) : null,
      memoryUtilPct: memoryUtilPct != null ? Number(memoryUtilPct.toFixed(1)) : null,
      alert,
    };
  });
}

export function enrichPods(pods: PodHealth[], restartAlertThreshold: number): PodHealth[] {
  return pods.map((p) => {
    const highlightReasons = [...p.highlightReasons];
    if (p.restarts >= restartAlertThreshold) {
      highlightReasons.push(`restarts:${p.restarts}`);
    }
    return {
      ...p,
      highlighted: highlightReasons.length > 0,
      highlightReasons: [...new Set(highlightReasons)],
    };
  });
}

export function enrichPvcs(pvcs: PvcInfo[], pvcAlertThresholdPct: number): PvcInfo[] {
  return pvcs.map((p) => {
    const usagePct =
      p.usedBytes != null && p.capacityBytes > 0
        ? Number(((p.usedBytes / p.capacityBytes) * 100).toFixed(1))
        : p.usagePct;
    return {
      ...p,
      usagePct,
      alert: usagePct != null && usagePct >= pvcAlertThresholdPct,
    };
  });
}

export function buildHealthAlerts(input: {
  workloads: WorkloadInfo[];
  nodes: NodeInfo[];
  pods: PodHealth[];
  pvcs: PvcInfo[];
  thresholds: Thresholds;
}): { alerts: Alert[]; recommendations: Recommendation[] } {
  const { workloads, nodes, pods, pvcs, thresholds } = input;
  const alerts: Alert[] = [];
  const recommendations: Recommendation[] = [];

  for (const p of pods) {
    if (p.highlightReasons.some((r) => !r.startsWith("restarts:"))) {
      alerts.push({
        id: `pod-failure:${p.namespace}/${p.name}`,
        category: "pod-failure",
        severity: p.reason === "CrashLoopBackOff" || p.phase === "Failed" ? "critical" : "high",
        namespace: p.namespace,
        targetKind: "Pod",
        targetName: p.name,
        title: `Pod ${p.name} is ${p.reason}`,
        reason: p.message || `Pod phase=${p.phase}, reason=${p.reason}`,
        highlighted: true,
        evidence: { phase: p.phase, reason: p.reason, restarts: p.restarts, node: p.nodeName },
      });
      recommendations.push({
        id: `pod-failure:${p.namespace}/${p.name}`,
        category: "pod-failure",
        severity: p.reason === "CrashLoopBackOff" || p.phase === "Failed" ? "critical" : "high",
        namespace: p.namespace,
        targetKind: "Pod",
        targetName: p.name,
        title: `Investigate failed pod ${p.name}`,
        reason: `Highlighted status: ${p.reason}. Check events and logs; this pod needs attention.`,
        confidence: "high",
        current: { phase: p.phase, reason: p.reason, restarts: p.restarts },
        suggested: { action: "kubectl describe/logs and remediate" },
        estimatedMonthlySavingsUsd: null,
        kubectlSnippet: `kubectl describe pod ${p.name} -n ${p.namespace}\nkubectl logs ${p.name} -n ${p.namespace} --all-containers --tail=100`,
        yamlPatch: "# No YAML patch — operational remediation required\n",
        evidence: { message: p.message },
      });
    }

    if (p.restarts >= thresholds.restartAlertThreshold) {
      alerts.push({
        id: `pod-restart:${p.namespace}/${p.name}`,
        category: "pod-restart",
        severity: p.restarts >= thresholds.restartAlertThreshold * 3 ? "high" : "medium",
        namespace: p.namespace,
        targetKind: "Pod",
        targetName: p.name,
        title: `Pod ${p.name} restarted ${p.restarts} times`,
        reason: `Restart count ${p.restarts} exceeds threshold ${thresholds.restartAlertThreshold}.`,
        highlighted: true,
        evidence: { restarts: p.restarts, phase: p.phase, reason: p.reason },
      });
      recommendations.push({
        id: `pod-restart:${p.namespace}/${p.name}`,
        category: "pod-restart",
        severity: p.restarts >= thresholds.restartAlertThreshold * 3 ? "high" : "medium",
        namespace: p.namespace,
        targetKind: "Pod",
        targetName: p.name,
        title: `High restarts on ${p.name}`,
        reason: `Container restart count is ${p.restarts}. Investigate OOM, crash loops, or readiness probes.`,
        confidence: "high",
        current: { restarts: p.restarts },
        suggested: { action: "inspect logs and resource limits" },
        estimatedMonthlySavingsUsd: null,
        kubectlSnippet: `kubectl get pod ${p.name} -n ${p.namespace} -o jsonpath='{.status.containerStatuses[*].restartCount}{\"\\n\"}'\nkubectl logs ${p.name} -n ${p.namespace} --previous --tail=100`,
        yamlPatch: "# No YAML patch — investigate crash/OOM root cause\n",
        evidence: {},
      });
    }
  }

  for (const w of workloads) {
    if (!w.overAllocated || !w.usage) continue;
    const perReplicaCpuReq = w.replicas > 0 ? w.requests.cpuMillicores / w.replicas : w.requests.cpuMillicores;
    const perReplicaMemReq = w.replicas > 0 ? w.requests.memoryBytes / w.replicas : w.requests.memoryBytes;
    const perReplicaCpuLim = w.replicas > 0 ? w.limits.cpuMillicores / w.replicas : w.limits.cpuMillicores;
    const perReplicaMemLim = w.replicas > 0 ? w.limits.memoryBytes / w.replicas : w.limits.memoryBytes;
    const perReplicaCpuUsage = w.replicas > 0 ? w.usage.cpuMillicores / w.replicas : w.usage.cpuMillicores;
    const perReplicaMemUsage = w.replicas > 0 ? w.usage.memoryBytes / w.replicas : w.usage.memoryBytes;
    const suggestedCpuReq = Math.max(50, Math.round(perReplicaCpuUsage * thresholds.headroom));
    const suggestedMemReq = Math.max(32 * 1024 * 1024, Math.round(perReplicaMemUsage * thresholds.headroom));
    const suggestedCpuLim = Math.max(suggestedCpuReq, Math.round(suggestedCpuReq * 1.5));
    const suggestedMemLim = Math.max(suggestedMemReq, Math.round(suggestedMemReq * 1.5));

    alerts.push({
      id: `over-allocation:${w.namespace}/${w.kind}/${w.name}`,
      category: "over-allocation",
      severity: "medium",
      namespace: w.namespace,
      targetKind: w.kind,
      targetName: w.name,
      title: `Over-allocated resources on ${w.name}`,
      reason: `Usage is below ${thresholds.overAllocThresholdPct}% of requests/limits (CPU req ${w.cpuRequestUtilPct ?? "n/a"}%, mem req ${w.memoryRequestUtilPct ?? "n/a"}%, CPU lim ${w.cpuLimitUtilPct ?? "n/a"}%, mem lim ${w.memoryLimitUtilPct ?? "n/a"}%).`,
      highlighted: true,
      evidence: {
        cpuRequestUtilPct: w.cpuRequestUtilPct,
        memoryRequestUtilPct: w.memoryRequestUtilPct,
        cpuLimitUtilPct: w.cpuLimitUtilPct,
        memoryLimitUtilPct: w.memoryLimitUtilPct,
      },
    });

    recommendations.push({
      id: `over-allocation:${w.namespace}/${w.kind}/${w.name}`,
      category: "over-allocation",
      severity: "medium",
      namespace: w.namespace,
      targetKind: w.kind,
      targetName: w.name,
      title: `Reduce over-allocated requests/limits for ${w.name}`,
      reason:
        "CPU/memory requests and/or limits are significantly above observed usage — wasted capacity and harder packing.",
      confidence: "medium",
      current: {
        cpuRequest: formatCpu(perReplicaCpuReq),
        memoryRequest: formatMemory(perReplicaMemReq),
        cpuLimit: formatCpu(perReplicaCpuLim),
        memoryLimit: formatMemory(perReplicaMemLim),
        cpuUsage: formatCpu(perReplicaCpuUsage),
        memoryUsage: formatMemory(perReplicaMemUsage),
      },
      suggested: {
        cpuRequest: formatCpu(suggestedCpuReq),
        memoryRequest: formatMemory(suggestedMemReq),
        cpuLimit: formatCpu(suggestedCpuLim),
        memoryLimit: formatMemory(suggestedMemLim),
      },
      estimatedMonthlySavingsUsd: null,
      kubectlSnippet: `kubectl set resources ${w.kind.toLowerCase()}/${w.name} -n ${w.namespace} --requests=cpu=${formatCpu(suggestedCpuReq)},memory=${formatMemory(suggestedMemReq)} --limits=cpu=${formatCpu(suggestedCpuLim)},memory=${formatMemory(suggestedMemLim)}`,
      yamlPatch: `apiVersion: apps/v1
kind: ${w.kind}
metadata:
  name: ${w.name}
  namespace: ${w.namespace}
spec:
  template:
    spec:
      containers:
        - name: ${w.containers[0]?.name ?? "app"}
          resources:
            requests:
              cpu: ${formatCpu(suggestedCpuReq)}
              memory: ${formatMemory(suggestedMemReq)}
            limits:
              cpu: ${formatCpu(suggestedCpuLim)}
              memory: ${formatMemory(suggestedMemLim)}
`,
      evidence: {
        overAllocThresholdPct: thresholds.overAllocThresholdPct,
      },
    });
  }

  for (const pvc of pvcs) {
    if (!pvc.alert || pvc.usagePct == null) continue;
    alerts.push({
      id: `pvc:${pvc.namespace}/${pvc.name}`,
      category: "pvc",
      severity: pvc.usagePct >= 90 ? "critical" : "high",
      namespace: pvc.namespace,
      targetKind: "PersistentVolumeClaim",
      targetName: pvc.name,
      title: `PVC ${pvc.name} at ${pvc.usagePct}%`,
      reason: `Storage usage ${pvc.usagePct}% exceeds threshold ${thresholds.pvcAlertThresholdPct}%.`,
      highlighted: true,
      evidence: {
        usagePct: pvc.usagePct,
        usedBytes: pvc.usedBytes,
        capacityBytes: pvc.capacityBytes,
      },
    });
    recommendations.push({
      id: `pvc:${pvc.namespace}/${pvc.name}`,
      category: "pvc",
      severity: pvc.usagePct >= 90 ? "critical" : "high",
      namespace: pvc.namespace,
      targetKind: "PersistentVolumeClaim",
      targetName: pvc.name,
      title: `Expand or reclaim PVC ${pvc.name}`,
      reason: `PVC is above ${thresholds.pvcAlertThresholdPct}% full. Expand capacity or clean unused data.`,
      confidence: pvc.usedBytes != null ? "high" : "medium",
      current: { usagePct: pvc.usagePct, capacityBytes: pvc.capacityBytes },
      suggested: { action: "expand PVC or free disk" },
      estimatedMonthlySavingsUsd: null,
      kubectlSnippet: `kubectl get pvc ${pvc.name} -n ${pvc.namespace} -o yaml\n# Consider: kubectl patch pvc ${pvc.name} -n ${pvc.namespace} -p '{"spec":{"resources":{"requests":{"storage":"NEWsize"}}}}'`,
      yamlPatch: `# Expand storage request carefully (StorageClass must allow expansion)\napiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: ${pvc.name}\n  namespace: ${pvc.namespace}\nspec:\n  resources:\n    requests:\n      storage: <increase-me>\n`,
      evidence: {},
    });
  }

  for (const n of nodes) {
    if (!n.alert) continue;
    alerts.push({
      id: `node:${n.name}`,
      category: "node",
      severity:
        (n.cpuUtilPct ?? 0) >= 90 || (n.memoryUtilPct ?? 0) >= 90 ? "critical" : "high",
      namespace: "",
      targetKind: "Node",
      targetName: n.name,
      title: `Node ${n.name} usage alert`,
      reason: `Node utilization exceeds ${thresholds.nodeAlertThresholdPct}% (CPU ${n.cpuUtilPct ?? "n/a"}%, memory ${n.memoryUtilPct ?? "n/a"}%).`,
      highlighted: true,
      evidence: {
        cpuUtilPct: n.cpuUtilPct,
        memoryUtilPct: n.memoryUtilPct,
        instanceType: n.instanceType,
      },
    });
    recommendations.push({
      id: `node-pressure:${n.name}`,
      category: "node",
      severity:
        (n.cpuUtilPct ?? 0) >= 90 || (n.memoryUtilPct ?? 0) >= 90 ? "critical" : "high",
      namespace: "",
      targetKind: "Node",
      targetName: n.name,
      title: `Scale or rebalance away from ${n.name}`,
      reason: "High node usage can cause throttling and eviction. Add capacity or move workloads.",
      confidence: "high",
      current: { cpuUtilPct: n.cpuUtilPct, memoryUtilPct: n.memoryUtilPct },
      suggested: { action: "scale node group or reschedule pods" },
      estimatedMonthlySavingsUsd: null,
      kubectlSnippet: `kubectl describe node ${n.name}\nkubectl top node ${n.name}`,
      yamlPatch: "# Operational: scale node group / Cluster Autoscaler\n",
      evidence: {},
    });
  }

  return { alerts, recommendations };
}
