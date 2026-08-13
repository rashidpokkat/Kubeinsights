import type {
  ClusterSummary,
  HpaInfo,
  NodeInfo,
  PodHealth,
  PvcInfo,
  Recommendation,
  TrafficHint,
  WorkloadInfo,
} from "../types.js";
import { estimateNodeHourlyCost } from "../cost/pricing.js";
import { generateRecommendations } from "../recommend/engine.js";
import {
  buildHealthAlerts,
  enrichNodes,
  enrichPods,
  enrichPvcs,
  enrichWorkloads,
} from "../health/enrich.js";

export function demoInventory(): {
  namespaces: string[];
  allNamespaces: string[];
  nodes: NodeInfo[];
  workloads: WorkloadInfo[];
  hpas: HpaInfo[];
  services: { namespace: string; name: string; type: string }[];
  pods: PodHealth[];
  pvcs: PvcInfo[];
  traffic: TrafficHint[];
  summaryExtras: Partial<ClusterSummary>;
} {
  const nodes: NodeInfo[] = [
    {
      name: "ip-10-0-1-10.ec2.internal",
      provider: "aws",
      instanceType: "m5.xlarge",
      region: "us-east-1",
      zone: "us-east-1a",
      capacity: { cpuMillicores: 4000, memoryBytes: 16 * 1024 ** 3 },
      allocatable: { cpuMillicores: 3920, memoryBytes: 15 * 1024 ** 3 },
      usage: { cpuMillicores: 3400, memoryBytes: 13 * 1024 ** 3 },
      labels: {
        "node.kubernetes.io/instance-type": "m5.xlarge",
        "eks.amazonaws.com/nodegroup": "default",
        "topology.kubernetes.io/region": "us-east-1",
      },
      hourlyCostUsd: estimateNodeHourlyCost("aws", "m5.xlarge", "us-east-1"),
      cpuUtilPct: null,
      memoryUtilPct: null,
      alert: false,
    },
    {
      name: "ip-10-0-2-22.ec2.internal",
      provider: "aws",
      instanceType: "m5.xlarge",
      region: "us-east-1",
      zone: "us-east-1b",
      capacity: { cpuMillicores: 4000, memoryBytes: 16 * 1024 ** 3 },
      allocatable: { cpuMillicores: 3920, memoryBytes: 15 * 1024 ** 3 },
      usage: { cpuMillicores: 2100, memoryBytes: 9 * 1024 ** 3 },
      labels: {
        "node.kubernetes.io/instance-type": "m5.xlarge",
        "eks.amazonaws.com/nodegroup": "default",
        "topology.kubernetes.io/region": "us-east-1",
      },
      hourlyCostUsd: estimateNodeHourlyCost("aws", "m5.xlarge", "us-east-1"),
      cpuUtilPct: null,
      memoryUtilPct: null,
      alert: false,
    },
    {
      name: "gke-pool-n2-a",
      provider: "gcp",
      instanceType: "n2-standard-4",
      region: "us-central1",
      zone: "us-central1-a",
      capacity: { cpuMillicores: 4000, memoryBytes: 16 * 1024 ** 3 },
      allocatable: { cpuMillicores: 3920, memoryBytes: 15 * 1024 ** 3 },
      usage: { cpuMillicores: 400, memoryBytes: 2 * 1024 ** 3 },
      labels: {
        "node.kubernetes.io/instance-type": "n2-standard-4",
        "cloud.google.com/gke-nodepool": "default-pool",
        "topology.kubernetes.io/region": "us-central1",
      },
      hourlyCostUsd: estimateNodeHourlyCost("gcp", "n2-standard-4", "us-central1"),
      cpuUtilPct: null,
      memoryUtilPct: null,
      alert: false,
    },
  ];

  const hpas: HpaInfo[] = [
    {
      name: "checkout-hpa",
      namespace: "prod",
      minReplicas: 4,
      maxReplicas: 20,
      currentReplicas: 4,
      targetCpuUtilization: 50,
      targetMemoryUtilization: null,
    },
  ];

  const workloads: WorkloadInfo[] = [
    {
      kind: "Deployment",
      namespace: "prod",
      name: "api-gateway",
      replicas: 3,
      readyReplicas: 3,
      containers: [
        {
          name: "gateway",
          requests: { cpuMillicores: 1000, memoryBytes: 1 * 1024 ** 3 },
          limits: { cpuMillicores: 2000, memoryBytes: 2 * 1024 ** 3 },
          usage: { cpuMillicores: 120, memoryBytes: 180 * 1024 ** 2 },
        },
      ],
      requests: { cpuMillicores: 3000, memoryBytes: 3 * 1024 ** 3 },
      limits: { cpuMillicores: 6000, memoryBytes: 6 * 1024 ** 3 },
      usage: { cpuMillicores: 360, memoryBytes: 540 * 1024 ** 2 },
      hasHpa: false,
      hpa: null,
      labels: { app: "api-gateway" },
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    },
    {
      kind: "Deployment",
      namespace: "prod",
      name: "checkout",
      replicas: 4,
      readyReplicas: 4,
      containers: [
        {
          name: "checkout",
          requests: { cpuMillicores: 500, memoryBytes: 512 * 1024 ** 2 },
          limits: { cpuMillicores: 1000, memoryBytes: 1 * 1024 ** 3 },
          usage: { cpuMillicores: 80, memoryBytes: 200 * 1024 ** 2 },
        },
      ],
      requests: { cpuMillicores: 2000, memoryBytes: 2 * 1024 ** 3 },
      limits: { cpuMillicores: 4000, memoryBytes: 4 * 1024 ** 3 },
      usage: { cpuMillicores: 320, memoryBytes: 800 * 1024 ** 2 },
      hasHpa: true,
      hpa: hpas[0],
      labels: { app: "checkout" },
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    },
    {
      kind: "Deployment",
      namespace: "prod",
      name: "worker",
      replicas: 2,
      readyReplicas: 1,
      containers: [
        {
          name: "worker",
          requests: { cpuMillicores: 0, memoryBytes: 0 },
          limits: { cpuMillicores: 0, memoryBytes: 0 },
          usage: { cpuMillicores: 50, memoryBytes: 100 * 1024 ** 2 },
        },
      ],
      requests: { cpuMillicores: 0, memoryBytes: 0 },
      limits: { cpuMillicores: 0, memoryBytes: 0 },
      usage: { cpuMillicores: 100, memoryBytes: 200 * 1024 ** 2 },
      hasHpa: false,
      hpa: null,
      labels: { app: "worker" },
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    },
    {
      kind: "StatefulSet",
      namespace: "data",
      name: "redis",
      replicas: 1,
      readyReplicas: 1,
      containers: [
        {
          name: "redis",
          requests: { cpuMillicores: 250, memoryBytes: 512 * 1024 ** 2 },
          limits: { cpuMillicores: 500, memoryBytes: 1 * 1024 ** 3 },
          usage: { cpuMillicores: 40, memoryBytes: 120 * 1024 ** 2 },
        },
      ],
      requests: { cpuMillicores: 250, memoryBytes: 512 * 1024 ** 2 },
      limits: { cpuMillicores: 500, memoryBytes: 1 * 1024 ** 3 },
      usage: { cpuMillicores: 40, memoryBytes: 120 * 1024 ** 2 },
      hasHpa: false,
      hpa: null,
      labels: { app: "redis" },
      overAllocated: false,
      cpuRequestUtilPct: null,
      memoryRequestUtilPct: null,
      cpuLimitUtilPct: null,
      memoryLimitUtilPct: null,
    },
  ];

  const pods: PodHealth[] = [
    {
      namespace: "prod",
      name: "api-gateway-7d8f9c-abc12",
      nodeName: "ip-10-0-2-22.ec2.internal",
      phase: "Running",
      reason: "Running",
      ready: true,
      restarts: 0,
      message: null,
      highlighted: false,
      highlightReasons: [],
    },
    {
      namespace: "prod",
      name: "worker-5b6c7d-xyz99",
      nodeName: "ip-10-0-1-10.ec2.internal",
      phase: "Running",
      reason: "CrashLoopBackOff",
      ready: false,
      restarts: 14,
      message: "back-off restarting failed container",
      highlighted: true,
      highlightReasons: ["CrashLoopBackOff"],
    },
    {
      namespace: "prod",
      name: "payments-0a1b2c-pend01",
      nodeName: null,
      phase: "Pending",
      reason: "Pending",
      ready: false,
      restarts: 0,
      message: "0/3 nodes are available: insufficient cpu",
      highlighted: true,
      highlightReasons: ["Pending"],
    },
    {
      namespace: "data",
      name: "redis-0",
      nodeName: "ip-10-0-2-22.ec2.internal",
      phase: "Running",
      reason: "Running",
      ready: true,
      restarts: 5,
      message: null,
      highlighted: false,
      highlightReasons: [],
    },
    {
      namespace: "kube-system",
      name: "coredns-abc",
      nodeName: "ip-10-0-1-10.ec2.internal",
      phase: "Running",
      reason: "Running",
      ready: true,
      restarts: 0,
      message: null,
      highlighted: false,
      highlightReasons: [],
    },
  ];

  const pvcs: PvcInfo[] = [
    {
      namespace: "data",
      name: "redis-data",
      capacityBytes: 10 * 1024 ** 3,
      usedBytes: 8.7 * 1024 ** 3,
      usagePct: 87,
      storageClass: "gp3",
      phase: "Bound",
      alert: false,
    },
    {
      namespace: "prod",
      name: "checkout-cache",
      capacityBytes: 5 * 1024 ** 3,
      usedBytes: 1.2 * 1024 ** 3,
      usagePct: 24,
      storageClass: "gp3",
      phase: "Bound",
      alert: false,
    },
  ];

  const traffic: TrafficHint[] = [
    {
      namespace: "prod",
      service: "api-gateway",
      requestsPerSecond: 12.4,
      note: "nginx ingress request rate",
    },
    {
      namespace: "prod",
      service: "checkout",
      requestsPerSecond: 0.02,
      note: "nginx ingress request rate",
    },
  ];

  return {
    namespaces: ["default", "prod", "data", "kub-insights"],
    allNamespaces: ["default", "prod", "data", "kub-insights", "kube-system"],
    nodes,
    workloads,
    hpas,
    services: [
      { namespace: "prod", name: "api-gateway", type: "ClusterIP" },
      { namespace: "prod", name: "checkout", type: "ClusterIP" },
      { namespace: "data", name: "redis", type: "ClusterIP" },
    ],
    pods,
    pvcs,
    traffic,
    summaryExtras: { metricsSource: "demo", provider: "aws" },
  };
}

export function demoRecommendations(headroom: number): Recommendation[] {
  const inv = demoInventory();
  const hourly = inv.nodes.reduce((s, n) => s + (n.hourlyCostUsd ?? 0), 0);
  const thresholds = {
    pvcAlertThresholdPct: 80,
    nodeAlertThresholdPct: 80,
    restartAlertThreshold: 3,
    overAllocThresholdPct: 40,
    headroom,
  };
  const nodes = enrichNodes(inv.nodes, thresholds.nodeAlertThresholdPct);
  const workloads = enrichWorkloads(inv.workloads, thresholds.overAllocThresholdPct);
  const pods = enrichPods(inv.pods, thresholds.restartAlertThreshold);
  const pvcs = enrichPvcs(inv.pvcs, thresholds.pvcAlertThresholdPct);
  const base = generateRecommendations({
    workloads,
    nodes,
    headroom,
    clusterHourlyCost: hourly || null,
    traffic: inv.traffic,
  });
  const health = buildHealthAlerts({ workloads, nodes, pods, pvcs, thresholds });
  return [...health.recommendations, ...base];
}
