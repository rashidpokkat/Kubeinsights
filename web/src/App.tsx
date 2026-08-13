import { useEffect, useMemo, useState } from "react";
import {
  api,
  formatCpu,
  formatMemory,
  utilPct,
  type Alert,
  type ClusterSummary,
  type NodeInfo,
  type PodHealth,
  type PvcInfo,
  type Recommendation,
  type SnapshotMeta,
  type Workload,
} from "./api";

type Tab =
  | "alerts"
  | "recommendations"
  | "pods"
  | "workloads"
  | "pvcs"
  | "nodes"
  | "settings"
  | "snapshots";

export default function App() {
  const [tab, setTab] = useState<Tab>("alerts");
  const [summary, setSummary] = useState<ClusterSummary | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [workloads, setWorkloads] = useState<Workload[]>([]);
  const [nodes, setNodes] = useState<NodeInfo[]>([]);
  const [pods, setPods] = useState<PodHealth[]>([]);
  const [pvcs, setPvcs] = useState<PvcInfo[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [allNamespaces, setAllNamespaces] = useState<string[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [selected, setSelected] = useState<Recommendation | null>(null);
  const [namespace, setNamespace] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState(() => localStorage.getItem("kub_insights_token") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ignoreDraft, setIgnoreDraft] = useState("");
  const [retentionDays, setRetentionDays] = useState(2);
  const [retentionDraft, setRetentionDraft] = useState("2");

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [s, w, n, r, sn, p, pvc, a, ns, retention] = await Promise.all([
        api.summary(),
        api.workloads(),
        api.nodes(),
        api.recommendations(),
        api.snapshots(),
        api.pods(),
        api.pvcs(),
        api.alerts(),
        api.namespaces(),
        api.getRetention(),
      ]);
      setSummary(s.summary);
      setLastError(s.lastError);
      setWorkloads(w.items);
      setNodes(n.items);
      setRecommendations(r.items);
      setSnapshots(sn.items);
      setPods(p.items);
      setPvcs(pvc.items);
      setAlerts(a.items);
      setAllNamespaces(ns.all);
      setIgnored(ns.ignored);
      setIgnoreDraft(ns.ignored.join(", "));
      setRetentionDays(retention.retentionDays);
      setRetentionDraft(String(retention.retentionDays));
      setSelected((prev) => r.items.find((x) => x.id === prev?.id) ?? r.items[0] ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    const id = setInterval(() => void loadAll(), 60_000);
    return () => clearInterval(id);
  }, []);

  const namespaces = useMemo(
    () => [...new Set(workloads.map((w) => w.namespace))].sort(),
    [workloads]
  );

  const filteredRecs = useMemo(() => {
    return recommendations.filter((r) => {
      if (namespace && r.namespace && r.namespace !== namespace) return false;
      if (category && r.category !== category) return false;
      return true;
    });
  }, [recommendations, namespace, category]);

  const filteredWorkloads = useMemo(() => {
    return workloads.filter((w) => !namespace || w.namespace === namespace);
  }, [workloads, namespace]);

  const filteredPods = useMemo(() => {
    return pods.filter((p) => !namespace || p.namespace === namespace);
  }, [pods, namespace]);

  const filteredPvcs = useMemo(() => {
    return pvcs.filter((p) => !namespace || p.namespace === namespace);
  }, [pvcs, namespace]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (namespace && a.namespace && a.namespace !== namespace) return false;
      if (category && a.category !== category) return false;
      return true;
    });
  }, [alerts, namespace, category]);

  function saveToken() {
    if (token.trim()) localStorage.setItem("kub_insights_token", token.trim());
    else localStorage.removeItem("kub_insights_token");
    void loadAll();
  }

  async function refresh() {
    await api.refresh();
    await loadAll();
  }

  async function saveIgnored() {
    const list = ignoreDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    await api.setIgnoredNamespaces(list);
    await loadAll();
  }

  async function saveRetention() {
    const days = Number(retentionDraft);
    if (!Number.isFinite(days) || days < 1) {
      setError("Retention must be at least 1 day");
      return;
    }
    const res = await api.setRetention(days);
    setRetentionDays(res.retentionDays);
    setRetentionDraft(String(res.retentionDays));
    await loadAll();
  }

  function toggleIgnore(ns: string) {
    const set = new Set(ignored);
    if (set.has(ns)) set.delete(ns);
    else set.add(ns);
    setIgnoreDraft([...set].join(", "));
    void api.setIgnoredNamespaces([...set]).then(() => loadAll());
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>Kub Insights</h1>
          <p>
            Observe &amp; recommend — over-allocation, failed pods, PVC pressure, restarts, and node
            usage alerts. Ignored namespaces are excluded from observability.
          </p>
        </div>
        <div className="actions">
          <div className="auth-row">
            <input
              placeholder="API token (optional)"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              type="password"
            />
            <button className="btn" onClick={saveToken}>
              Save
            </button>
          </div>
          <button className="btn primary" onClick={() => void refresh()} disabled={loading}>
            Refresh
          </button>
        </div>
      </header>

      {error && <div className="error">Failed to load: {error}</div>}
      {lastError && <div className="muted">Note: {lastError}</div>}

      <section className="grid-stats">
        <Stat label="Alerts" value={summary?.alerts ?? "—"} highlight={(summary?.alerts ?? 0) > 0} />
        <Stat label="Unhealthy pods" value={summary?.unhealthyPods ?? "—"} highlight={(summary?.unhealthyPods ?? 0) > 0} />
        <Stat label="High restarts" value={summary?.highRestartPods ?? "—"} highlight={(summary?.highRestartPods ?? 0) > 0} />
        <Stat label="Over-allocated" value={summary?.overAllocatedWorkloads ?? "—"} />
        <Stat label="PVC alerts" value={summary?.pvcAlerts ?? "—"} highlight={(summary?.pvcAlerts ?? 0) > 0} />
        <Stat label="Node alerts" value={summary?.nodeAlerts ?? "—"} highlight={(summary?.nodeAlerts ?? 0) > 0} />
        <Stat
          label="Potential savings"
          value={summary ? `$${summary.potentialMonthlySavingsUsd.toLocaleString()}` : "—"}
          highlight
        />
        <Stat label="Ignored NS" value={summary?.ignoredNamespaces?.length ?? "—"} />
      </section>

      <nav className="tabs">
        {(
          [
            ["alerts", "Alerts"],
            ["pods", "Pods"],
            ["workloads", "Workloads"],
            ["pvcs", "PVCs"],
            ["nodes", "Nodes"],
            ["recommendations", "Recommendations"],
            ["settings", "Settings"],
            ["snapshots", "Snapshots"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={`tab ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "alerts" && (
        <div className="panel">
          <div className="toolbar">
            <select value={namespace} onChange={(e) => setNamespace(e.target.value)}>
              <option value="">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              <option value="pod-failure">Pod failure</option>
              <option value="pod-restart">Pod restart</option>
              <option value="over-allocation">Over-allocation</option>
              <option value="pvc">PVC</option>
              <option value="node">Node</option>
            </select>
            <span className="muted">{filteredAlerts.length} alerts</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Category</th>
                  <th>Title</th>
                  <th>Target</th>
                </tr>
              </thead>
              <tbody>
                {filteredAlerts.map((a) => (
                  <tr key={a.id} className="row-alert">
                    <td>
                      <span className={`badge ${a.severity}`}>{a.severity}</span>
                    </td>
                    <td>{a.category}</td>
                    <td>
                      <div>{a.title}</div>
                      <div className="muted">{a.reason}</div>
                    </td>
                    <td className="mono">
                      {a.namespace ? `${a.namespace}/` : ""}
                      {a.targetName}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "pods" && (
        <div className="panel">
          <div className="toolbar">
            <select value={namespace} onChange={(e) => setNamespace(e.target.value)}>
              <option value="">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
            <span className="muted">
              {filteredPods.filter((p) => p.highlighted).length} highlighted / {filteredPods.length}
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pod</th>
                  <th>Phase / Reason</th>
                  <th>Restarts</th>
                  <th>Node</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {filteredPods.map((p) => (
                  <tr
                    key={`${p.namespace}/${p.name}`}
                    className={p.highlighted ? "row-alert" : undefined}
                  >
                    <td className="mono">
                      {p.namespace}/{p.name}
                    </td>
                    <td>
                      <span className={`badge ${p.highlighted ? "high" : "info"}`}>
                        {p.reason}
                      </span>
                      {p.highlightReasons.length > 0 && (
                        <div className="muted">{p.highlightReasons.join(", ")}</div>
                      )}
                    </td>
                    <td className={p.restarts >= 3 ? "warn-text" : undefined}>{p.restarts}</td>
                    <td className="mono">{p.nodeName ?? "—"}</td>
                    <td className="muted">{p.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "workloads" && (
        <div className="panel">
          <div className="toolbar">
            <select value={namespace} onChange={(e) => setNamespace(e.target.value)}>
              <option value="">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Workload</th>
                  <th>Requests util</th>
                  <th>Limits util</th>
                  <th>Requests</th>
                  <th>Limits</th>
                  <th>Usage</th>
                </tr>
              </thead>
              <tbody>
                {filteredWorkloads.map((w) => (
                  <tr
                    key={`${w.namespace}/${w.kind}/${w.name}`}
                    className={w.overAllocated ? "row-warn" : undefined}
                  >
                    <td>
                      <div className="mono">
                        {w.namespace}/{w.name}
                      </div>
                      <div className="muted">
                        {w.kind}
                        {w.overAllocated ? " · over-allocated" : ""}
                      </div>
                    </td>
                    <td className="mono">
                      CPU {w.cpuRequestUtilPct ?? "—"}% / Mem {w.memoryRequestUtilPct ?? "—"}%
                    </td>
                    <td className="mono">
                      CPU {w.cpuLimitUtilPct ?? "—"}% / Mem {w.memoryLimitUtilPct ?? "—"}%
                    </td>
                    <td className="mono">
                      {formatCpu(w.requests.cpuMillicores)} / {formatMemory(w.requests.memoryBytes)}
                    </td>
                    <td className="mono">
                      {formatCpu(w.limits.cpuMillicores)} / {formatMemory(w.limits.memoryBytes)}
                    </td>
                    <td className="mono">
                      {w.usage
                        ? `${formatCpu(w.usage.cpuMillicores)} / ${formatMemory(w.usage.memoryBytes)}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "pvcs" && (
        <div className="panel">
          <div className="toolbar">
            <select value={namespace} onChange={(e) => setNamespace(e.target.value)}>
              <option value="">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
            <span className="muted">Alert threshold: 80%</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>PVC</th>
                  <th>Usage</th>
                  <th>Capacity</th>
                  <th>Class</th>
                  <th>Phase</th>
                </tr>
              </thead>
              <tbody>
                {filteredPvcs.map((p) => (
                  <tr key={`${p.namespace}/${p.name}`} className={p.alert ? "row-alert" : undefined}>
                    <td className="mono">
                      {p.namespace}/{p.name}
                    </td>
                    <td>
                      <div className="meter">
                        <span style={{ width: `${Math.min(100, p.usagePct ?? 0)}%` }} />
                      </div>
                      <div className={p.alert ? "warn-text" : "muted"}>
                        {p.usagePct != null ? `${p.usagePct}%` : "usage unknown"}
                      </div>
                    </td>
                    <td className="mono">{formatMemory(p.capacityBytes)}</td>
                    <td>{p.storageClass ?? "—"}</td>
                    <td>{p.phase}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "nodes" && (
        <div className="panel">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Node</th>
                  <th>Provider</th>
                  <th>Instance</th>
                  <th>CPU</th>
                  <th>Memory</th>
                  <th>Hourly $</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map((n) => {
                  const cpu = n.cpuUtilPct ?? utilPct(n.usage?.cpuMillicores ?? 0, n.allocatable.cpuMillicores);
                  const mem =
                    n.memoryUtilPct ?? utilPct(n.usage?.memoryBytes ?? 0, n.allocatable.memoryBytes);
                  return (
                    <tr key={n.name} className={n.alert ? "row-alert" : undefined}>
                      <td className="mono">{n.name}</td>
                      <td>{n.provider}</td>
                      <td className="mono">
                        {n.instanceType ?? "—"}
                        {n.region ? ` · ${n.region}` : ""}
                      </td>
                      <td>
                        <div className="meter">
                          <span style={{ width: `${cpu}%` }} />
                        </div>
                        <div className={n.alert && cpu >= 80 ? "warn-text" : "muted"}>
                          {cpu.toFixed(1)}%
                        </div>
                      </td>
                      <td>
                        <div className="meter">
                          <span style={{ width: `${mem}%` }} />
                        </div>
                        <div className={n.alert && mem >= 80 ? "warn-text" : "muted"}>
                          {mem.toFixed(1)}%
                        </div>
                      </td>
                      <td>{n.hourlyCostUsd != null ? `$${n.hourlyCostUsd}` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "recommendations" && (
        <div className="panel">
          <div className="toolbar">
            <select value={namespace} onChange={(e) => setNamespace(e.target.value)}>
              <option value="">All namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              <option value="over-allocation">Over-allocation</option>
              <option value="rightsizing">Rightsizing</option>
              <option value="pod-failure">Pod failure</option>
              <option value="pod-restart">Pod restart</option>
              <option value="pvc">PVC</option>
              <option value="node">Node</option>
              <option value="hpa">HPA</option>
              <option value="missing-requests">Missing requests</option>
            </select>
            <span className="muted">{filteredRecs.length} items</span>
          </div>
          <div className="detail">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Title</th>
                    <th>Target</th>
                    <th>Savings / mo</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecs.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelected(r)}
                      style={{ cursor: "pointer" }}
                      className={
                        ["pod-failure", "pod-restart", "pvc"].includes(r.category)
                          ? "row-alert"
                          : r.category === "over-allocation"
                            ? "row-warn"
                            : undefined
                      }
                    >
                      <td>
                        <span className={`badge ${r.severity}`}>{r.severity}</span>
                      </td>
                      <td>{r.title}</td>
                      <td className="mono">
                        {r.namespace ? `${r.namespace}/` : ""}
                        {r.targetName}
                      </td>
                      <td>
                        {r.estimatedMonthlySavingsUsd != null
                          ? `$${r.estimatedMonthlySavingsUsd}`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selected && (
              <div>
                <div className="card-block" style={{ marginBottom: 12 }}>
                  <h3>{selected.title}</h3>
                  <p className="muted">{selected.reason}</p>
                  <p className="muted">
                    Confidence: {selected.confidence} · Category: {selected.category}
                  </p>
                  <p className="mono">
                    Current: {JSON.stringify(selected.current)}
                    <br />
                    Suggested: {JSON.stringify(selected.suggested)}
                  </p>
                </div>
                <div className="card-block" style={{ marginBottom: 12 }}>
                  <h3>kubectl</h3>
                  <pre>{selected.kubectlSnippet}</pre>
                </div>
                <div className="card-block">
                  <h3>YAML patch (apply manually)</h3>
                  <pre>{selected.yamlPatch}</pre>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "settings" && (
        <div className="panel">
          <div className="card-block" style={{ margin: 14 }}>
            <h3>Data retention</h3>
            <p className="muted">
              Snapshot history older than this window is pruned automatically. Default is 2 days.
              Current: <strong>{retentionDays} day{retentionDays === 1 ? "" : "s"}</strong>.
            </p>
            <div className="auth-row" style={{ marginTop: 10 }}>
              <input
                type="number"
                min={1}
                step={1}
                style={{ width: 120 }}
                value={retentionDraft}
                onChange={(e) => setRetentionDraft(e.target.value)}
              />
              <span className="muted">days</span>
              <button className="btn primary" onClick={() => void saveRetention()}>
                Save retention
              </button>
            </div>
          </div>
          <div className="card-block" style={{ margin: 14 }}>
            <h3>Ignored namespaces</h3>
            <p className="muted">
              Namespaces listed here are excluded from observability, alerts, and recommendations.
            </p>
            <div className="auth-row" style={{ marginTop: 10 }}>
              <input
                style={{ flex: 1, minWidth: 280 }}
                value={ignoreDraft}
                onChange={(e) => setIgnoreDraft(e.target.value)}
                placeholder="kube-system, kube-public, ..."
              />
              <button className="btn primary" onClick={() => void saveIgnored()}>
                Save ignore list
              </button>
            </div>
            <div className="chip-row">
              {allNamespaces.map((ns) => (
                <button
                  key={ns}
                  className={`chip ${ignored.includes(ns) ? "ignored" : ""}`}
                  onClick={() => toggleIgnore(ns)}
                  type="button"
                >
                  {ignored.includes(ns) ? `Ignored: ${ns}` : ns}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "snapshots" && (
        <div className="panel">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Collected</th>
                  <th>Recommendations</th>
                  <th>Alerts</th>
                  <th>Potential savings</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">{s.id}</td>
                    <td>{new Date(s.createdAt).toLocaleString()}</td>
                    <td>{s.recommendationCount}</td>
                    <td>{s.summary.alerts ?? "—"}</td>
                    <td>${s.summary.potentialMonthlySavingsUsd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
}) {
  return (
    <div className={`stat ${highlight ? "stat-alert" : ""}`}>
      <div className="label">{label}</div>
      <div className={`value ${highlight ? "savings" : ""}`}>{value}</div>
    </div>
  );
}
