export type CloudProvider = "aws" | "gcp" | "azure" | "unknown";

export type ResourceQuantity = {
  cpuMillicores: number;
  memoryBytes: number;
};

export type NodeInfo = {
  name: string;
  provider: CloudProvider;
  instanceType: string | null;
  region: string | null;
  zone: string | null;
  capacity: ResourceQuantity;
  allocatable: ResourceQuantity;
  usage: ResourceQuantity | null;
  labels: Record<string, string>;
  hourlyCostUsd: number | null;
  cpuUtilPct: number | null;
  memoryUtilPct: number | null;
  alert: boolean;
};

export type WorkloadKind = "Deployment" | "StatefulSet" | "DaemonSet" | "ReplicaSet" | "Pod";

export type WorkloadInfo = {
  kind: WorkloadKind;
  namespace: string;
  name: string;
  replicas: number;
  readyReplicas: number;
  containers: ContainerResources[];
  requests: ResourceQuantity;
  limits: ResourceQuantity;
  usage: ResourceQuantity | null;
  hasHpa: boolean;
  hpa: HpaInfo | null;
  labels: Record<string, string>;
  overAllocated: boolean;
  cpuRequestUtilPct: number | null;
  memoryRequestUtilPct: number | null;
  cpuLimitUtilPct: number | null;
  memoryLimitUtilPct: number | null;
};

export type ContainerResources = {
  name: string;
  requests: ResourceQuantity;
  limits: ResourceQuantity;
  usage: ResourceQuantity | null;
};

export type HpaInfo = {
  name: string;
  namespace: string;
  minReplicas: number;
  maxReplicas: number;
  currentReplicas: number;
  targetCpuUtilization: number | null;
  targetMemoryUtilization: number | null;
};

export type PodPhase =
  | "Pending"
  | "Running"
  | "Succeeded"
  | "Failed"
  | "Unknown"
  | "CrashLoopBackOff"
  | "ImagePullBackOff"
  | "ErrImagePull"
  | "Error"
  | "OOMKilled"
  | "Evicted"
  | "CreateContainerConfigError"
  | "Other";

export type PodHealth = {
  namespace: string;
  name: string;
  nodeName: string | null;
  phase: string;
  reason: PodPhase | string;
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

export type AlertSeverity = "critical" | "high" | "medium" | "low" | "info";
export type AlertCategory =
  | "pod-failure"
  | "pod-restart"
  | "over-allocation"
  | "pvc"
  | "node"
  | "rightsizing"
  | "hpa"
  | "traffic"
  | "missing-requests";

export type Alert = {
  id: string;
  category: AlertCategory;
  severity: AlertSeverity;
  namespace: string;
  targetKind: string;
  targetName: string;
  title: string;
  reason: string;
  highlighted: boolean;
  evidence: Record<string, unknown>;
};

export type RecommendationSeverity = "critical" | "high" | "medium" | "low" | "info";
export type RecommendationCategory =
  | "rightsizing"
  | "hpa"
  | "node"
  | "traffic"
  | "missing-requests"
  | "over-allocation"
  | "pvc"
  | "pod-failure"
  | "pod-restart";

export type Recommendation = {
  id: string;
  category: RecommendationCategory;
  severity: RecommendationSeverity;
  namespace: string;
  targetKind: string;
  targetName: string;
  title: string;
  reason: string;
  confidence: "high" | "medium" | "low";
  current: Record<string, unknown>;
  suggested: Record<string, unknown>;
  estimatedMonthlySavingsUsd: number | null;
  kubectlSnippet: string;
  yamlPatch: string;
  evidence: Record<string, unknown>;
};

export type ClusterSummary = {
  provider: CloudProvider;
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
  metricsSource: "prometheus" | "metrics-server" | "demo" | "none";
  recommendations: number;
  alerts: number;
  collectedAt: string;
};

export type Snapshot = {
  id: string;
  createdAt: string;
  summary: ClusterSummary;
  recommendationCount: number;
  recommendations: Recommendation[];
};

export type TrafficHint = {
  namespace: string;
  service: string;
  requestsPerSecond: number | null;
  note: string;
};
