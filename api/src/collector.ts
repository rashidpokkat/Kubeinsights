import type { AppConfig } from "./config.js";
import {
  addResources,
  createK8sClients,
  emptyResources,
  listHpas,
  listNamespaces,
  listNodes,
  listPodHealth,
  listPvcs,
  listServices,
  listWorkloads,
  type K8sClients,
} from "./k8s/client.js";
import { collectMetrics, collectPvcUsage, collectTrafficHints } from "./metrics/collector.js";
import { estimateNodeHourlyCost } from "./cost/pricing.js";
import { generateRecommendations } from "./recommend/engine.js";
import {
  buildHealthAlerts,
  enrichNodes,
  enrichPods,
  enrichPvcs,
  enrichWorkloads,
} from "./health/enrich.js";
import { SnapshotStore } from "./store/snapshots.js";
import { SettingsStore } from "./store/settings.js";
import { demoInventory } from "./demo/data.js";
import type {
  Alert,
  ClusterSummary,
  CloudProvider,
  NodeInfo,
  PodHealth,
  PvcInfo,
  Recommendation,
  TrafficHint,
  WorkloadInfo,
} from "./types.js";

export type ClusterState = {
  namespaces: string[];
  allNamespaces: string[];
  ignoredNamespaces: string[];
  nodes: NodeInfo[];
  workloads: WorkloadInfo[];
  hpas: ReturnType<typeof demoInventory>["hpas"];
  services: { namespace: string; name: string; type: string }[];
  pods: PodHealth[];
  pvcs: PvcInfo[];
  traffic: TrafficHint[];
  alerts: Alert[];
  recommendations: Recommendation[];
  summary: ClusterSummary;
  lastError: string | null;
};

function majorityProvider(nodes: NodeInfo[]): CloudProvider {
  const counts: Record<string, number> = {};
  for (const n of nodes) counts[n.provider] = (counts[n.provider] ?? 0) + 1;
  let best: CloudProvider = "unknown";
  let max = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > max) {
      max = v;
      best = k as CloudProvider;
    }
  }
  return best;
}

function nsFilter<T extends { namespace: string }>(items: T[], ignored: Set<string>): T[] {
  return items.filter((i) => !ignored.has(i.namespace));
}

export class Collector {
  private clients: K8sClients | null;
  private state: ClusterState;
  private timer: NodeJS.Timeout | null = null;
  private refreshing = false;

  constructor(
    private config: AppConfig,
    private store: SnapshotStore,
    private settings: SettingsStore
  ) {
    this.clients = createK8sClients(config.demoMode);
    this.state = this.emptyState();
  }

  private thresholds() {
    return {
      pvcAlertThresholdPct: this.config.pvcAlertThresholdPct,
      nodeAlertThresholdPct: this.config.nodeAlertThresholdPct,
      restartAlertThreshold: this.config.restartAlertThreshold,
      overAllocThresholdPct: this.config.overAllocThresholdPct,
      headroom: this.config.headroom,
    };
  }

  private emptyState(): ClusterState {
    return {
      namespaces: [],
      allNamespaces: [],
      ignoredNamespaces: this.settings.getIgnoredNamespaces(),
      nodes: [],
      workloads: [],
      hpas: [],
      services: [],
      pods: [],
      pvcs: [],
      traffic: [],
      alerts: [],
      recommendations: [],
      summary: {
        provider: "unknown",
        namespaces: 0,
        ignoredNamespaces: this.settings.getIgnoredNamespaces(),
        nodes: 0,
        workloads: 0,
        hpas: 0,
        pods: 0,
        unhealthyPods: 0,
        highRestartPods: 0,
        pvcs: 0,
        pvcAlerts: 0,
        nodeAlerts: 0,
        overAllocatedWorkloads: 0,
        totalRequests: emptyResources(),
        totalUsage: emptyResources(),
        totalAllocatable: emptyResources(),
        estimatedHourlyCostUsd: null,
        estimatedMonthlyCostUsd: null,
        potentialMonthlySavingsUsd: 0,
        metricsSource: "none",
        recommendations: 0,
        alerts: 0,
        collectedAt: new Date().toISOString(),
      },
      lastError: null,
    };
  }

  getState(): ClusterState {
    return this.state;
  }

  getSettings(): SettingsStore {
    return this.settings;
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.config.refreshSeconds * 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<ClusterState> {
    if (this.refreshing) return this.state;
    this.refreshing = true;
    try {
      if (this.config.demoMode || !this.clients) {
        this.state = this.buildFromDemo();
      } else {
        this.state = await this.buildFromCluster(this.clients);
      }
      this.store.save(this.state.summary, this.state.recommendations);
      console.log(
        JSON.stringify({
          msg: "collection_complete",
          metricsSource: this.state.summary.metricsSource,
          workloads: this.state.workloads.length,
          unhealthyPods: this.state.summary.unhealthyPods,
          pvcAlerts: this.state.summary.pvcAlerts,
          nodeAlerts: this.state.summary.nodeAlerts,
          recommendations: this.state.recommendations.length,
        })
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.state = { ...this.state, lastError: message };
      console.error(JSON.stringify({ msg: "collection_failed", error: message }));
      if (this.config.demoMode || !this.clients) {
        this.state = this.buildFromDemo();
      }
    } finally {
      this.refreshing = false;
    }
    return this.state;
  }

  private finalize(input: {
    allNamespaces: string[];
    nodes: NodeInfo[];
    workloads: WorkloadInfo[];
    hpas: ClusterState["hpas"];
    services: ClusterState["services"];
    pods: PodHealth[];
    pvcs: PvcInfo[];
    traffic: TrafficHint[];
    metricsSource: ClusterSummary["metricsSource"];
    lastError: string | null;
  }): ClusterState {
    const ignored = this.settings.getIgnoredNamespaces();
    const ignoredSet = new Set(ignored);
    const thresholds = this.thresholds();

    let nodes = enrichNodes(input.nodes, thresholds.nodeAlertThresholdPct);
    let workloads = enrichWorkloads(
      nsFilter(input.workloads, ignoredSet),
      thresholds.overAllocThresholdPct
    );
    let pods = enrichPods(nsFilter(input.pods, ignoredSet), thresholds.restartAlertThreshold);
    let pvcs = enrichPvcs(nsFilter(input.pvcs, ignoredSet), thresholds.pvcAlertThresholdPct);
    const hpas = nsFilter(input.hpas, ignoredSet);
    const services = nsFilter(input.services, ignoredSet);
    const traffic = nsFilter(input.traffic, ignoredSet);
    const namespaces = input.allNamespaces.filter((n) => !ignoredSet.has(n));

    const hourly = nodes.reduce((s, n) => s + (n.hourlyCostUsd ?? 0), 0);
    const baseRecs = generateRecommendations({
      workloads,
      nodes,
      headroom: this.config.headroom,
      clusterHourlyCost: hourly || null,
      traffic,
    });
    const health = buildHealthAlerts({ workloads, nodes, pods, pvcs, thresholds });
    const recommendations = [...health.recommendations, ...baseRecs];
    // de-dupe by id
    const seen = new Set<string>();
    const deduped = recommendations.filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });

    const totalRequests = workloads.reduce((a, w) => addResources(a, w.requests), emptyResources());
    const totalUsage = workloads.reduce(
      (a, w) => addResources(a, w.usage ?? emptyResources()),
      emptyResources()
    );
    const totalAllocatable = nodes.reduce((a, n) => addResources(a, n.allocatable), emptyResources());
    const potential = deduped.reduce((s, r) => s + (r.estimatedMonthlySavingsUsd ?? 0), 0);
    const unhealthyPods = pods.filter((p) =>
      p.highlightReasons.some((r) => !r.startsWith("restarts:"))
    ).length;
    const highRestartPods = pods.filter((p) => p.restarts >= thresholds.restartAlertThreshold).length;

    return {
      namespaces,
      allNamespaces: input.allNamespaces,
      ignoredNamespaces: ignored,
      nodes,
      workloads,
      hpas,
      services,
      pods,
      pvcs,
      traffic,
      alerts: health.alerts,
      recommendations: deduped,
      lastError: input.lastError,
      summary: {
        provider: majorityProvider(nodes),
        namespaces: namespaces.length,
        ignoredNamespaces: ignored,
        nodes: nodes.length,
        workloads: workloads.length,
        hpas: hpas.length,
        pods: pods.length,
        unhealthyPods,
        highRestartPods,
        pvcs: pvcs.length,
        pvcAlerts: pvcs.filter((p) => p.alert).length,
        nodeAlerts: nodes.filter((n) => n.alert).length,
        overAllocatedWorkloads: workloads.filter((w) => w.overAllocated).length,
        totalRequests,
        totalUsage,
        totalAllocatable,
        estimatedHourlyCostUsd: hourly || null,
        estimatedMonthlyCostUsd: hourly ? Number((hourly * 730).toFixed(2)) : null,
        potentialMonthlySavingsUsd: Number(potential.toFixed(2)),
        metricsSource: input.metricsSource,
        recommendations: deduped.length,
        alerts: health.alerts.length,
        collectedAt: new Date().toISOString(),
      },
    };
  }

  private buildFromDemo(): ClusterState {
    const inv = demoInventory();
    return this.finalize({
      allNamespaces: inv.allNamespaces,
      nodes: inv.nodes,
      workloads: inv.workloads,
      hpas: inv.hpas,
      services: inv.services,
      pods: inv.pods,
      pvcs: inv.pvcs,
      traffic: inv.traffic,
      metricsSource: "demo",
      lastError: this.clients ? null : "No kubeconfig/cluster — running in demo mode",
    });
  }

  private async buildFromCluster(clients: K8sClients): Promise<ClusterState> {
    const [allNamespaces, nodesRaw, hpas, services, podsRaw, pvcsRaw] = await Promise.all([
      listNamespaces(clients),
      listNodes(clients),
      listHpas(clients),
      listServices(clients),
      listPodHealth(clients),
      listPvcs(clients),
    ]);
    let workloads = await listWorkloads(clients, hpas);
    const metrics = await collectMetrics(clients, this.config.prometheusUrl);
    const traffic = await collectTrafficHints(this.config.prometheusUrl);
    const pvcUsed = await collectPvcUsage(this.config.prometheusUrl);

    const nodeUsage = new Map(metrics.nodes.map((n) => [n.name, n.usage]));
    for (const n of nodesRaw) {
      n.usage = nodeUsage.get(n.name) ?? null;
      n.hourlyCostUsd = estimateNodeHourlyCost(n.provider, n.instanceType, n.region);
    }

    const podsByNs = new Map<string, typeof metrics.pods>();
    for (const p of metrics.pods) {
      const list = podsByNs.get(p.namespace) ?? [];
      list.push(p);
      podsByNs.set(p.namespace, list);
    }

    workloads = workloads.map((w) => {
      const pods = (podsByNs.get(w.namespace) ?? []).filter(
        (p) => p.name === w.name || p.name.startsWith(`${w.name}-`)
      );
      if (pods.length === 0) return w;
      const usage = pods.reduce((a, p) => addResources(a, p.usage), emptyResources());
      return { ...w, usage };
    });

    const pvcs = pvcsRaw.map((p) => {
      const used = pvcUsed.get(`${p.namespace}/${p.name}`);
      return used != null ? { ...p, usedBytes: used } : p;
    });

    return this.finalize({
      allNamespaces,
      nodes: nodesRaw,
      workloads,
      hpas,
      services,
      pods: podsRaw,
      pvcs,
      traffic,
      metricsSource: metrics.source,
      lastError: null,
    });
  }
}
