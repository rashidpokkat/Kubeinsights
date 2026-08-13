import { Router } from "express";
import type { Collector } from "../collector.js";
import type { SnapshotStore } from "../store/snapshots.js";

export function buildRoutes(collector: Collector, store: SnapshotStore): Router {
  const router = Router();

  router.get("/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });

  router.get("/readyz", (_req, res) => {
    const state = collector.getState();
    res.json({
      status: state.summary.collectedAt ? "ready" : "starting",
      collectedAt: state.summary.collectedAt,
      lastError: state.lastError,
    });
  });

  router.get("/api/v1/summary", (_req, res) => {
    const state = collector.getState();
    res.json({ summary: state.summary, lastError: state.lastError });
  });

  router.get("/api/v1/namespaces", (_req, res) => {
    const state = collector.getState();
    res.json({
      items: state.namespaces,
      all: state.allNamespaces,
      ignored: state.ignoredNamespaces,
    });
  });

  router.get("/api/v1/settings/ignored-namespaces", (_req, res) => {
    res.json({ items: collector.getSettings().getIgnoredNamespaces() });
  });

  router.put("/api/v1/settings/ignored-namespaces", async (req, res) => {
    const body = req.body as { namespaces?: unknown };
    if (!Array.isArray(body.namespaces)) {
      res.status(400).json({ error: "namespaces must be an array of strings" });
      return;
    }
    const namespaces = body.namespaces.map(String);
    const items = collector.getSettings().setIgnoredNamespaces(namespaces);
    await collector.refresh();
    res.json({ items });
  });

  router.get("/api/v1/settings/retention", (_req, res) => {
    res.json({
      retentionDays: store.getRetentionDays(),
      defaultDays: 2,
    });
  });

  router.put("/api/v1/settings/retention", (req, res) => {
    const body = req.body as { retentionDays?: unknown };
    const days = Number(body.retentionDays);
    if (!Number.isFinite(days) || days < 1) {
      res.status(400).json({ error: "retentionDays must be a number >= 1" });
      return;
    }
    const retentionDays = collector.getSettings().setRetentionDays(days);
    store.setRetentionDays(retentionDays);
    res.json({ retentionDays, defaultDays: 2 });
  });

  router.get("/api/v1/nodes", (req, res) => {
    let items = collector.getState().nodes;
    const provider = req.query.provider;
    const alertsOnly = req.query.alertsOnly === "true";
    if (typeof provider === "string" && provider) {
      items = items.filter((n) => n.provider === provider);
    }
    if (alertsOnly) items = items.filter((n) => n.alert);
    res.json({ items });
  });

  router.get("/api/v1/workloads", (req, res) => {
    let items = collector.getState().workloads;
    const ns = req.query.namespace;
    const overAllocated = req.query.overAllocated === "true";
    if (typeof ns === "string" && ns) {
      items = items.filter((w) => w.namespace === ns);
    }
    if (overAllocated) items = items.filter((w) => w.overAllocated);
    res.json({ items });
  });

  router.get("/api/v1/pods", (req, res) => {
    let items = collector.getState().pods;
    const ns = req.query.namespace;
    const highlighted = req.query.highlighted === "true";
    if (typeof ns === "string" && ns) {
      items = items.filter((p) => p.namespace === ns);
    }
    if (highlighted) items = items.filter((p) => p.highlighted);
    res.json({ items });
  });

  router.get("/api/v1/pvcs", (req, res) => {
    let items = collector.getState().pvcs;
    const ns = req.query.namespace;
    const alertsOnly = req.query.alertsOnly === "true";
    if (typeof ns === "string" && ns) {
      items = items.filter((p) => p.namespace === ns);
    }
    if (alertsOnly) items = items.filter((p) => p.alert);
    res.json({ items });
  });

  router.get("/api/v1/alerts", (req, res) => {
    let items = collector.getState().alerts;
    const category = req.query.category;
    const severity = req.query.severity;
    const ns = req.query.namespace;
    if (typeof category === "string" && category) {
      items = items.filter((a) => a.category === category);
    }
    if (typeof severity === "string" && severity) {
      items = items.filter((a) => a.severity === severity);
    }
    if (typeof ns === "string" && ns) {
      items = items.filter((a) => a.namespace === ns);
    }
    res.json({ items });
  });

  router.get("/api/v1/hpas", (_req, res) => {
    res.json({ items: collector.getState().hpas });
  });

  router.get("/api/v1/services", (_req, res) => {
    res.json({ items: collector.getState().services });
  });

  router.get("/api/v1/traffic", (_req, res) => {
    res.json({ items: collector.getState().traffic });
  });

  router.get("/api/v1/recommendations", (req, res) => {
    let items = collector.getState().recommendations;
    const category = req.query.category;
    const severity = req.query.severity;
    const ns = req.query.namespace;
    if (typeof category === "string" && category) {
      items = items.filter((r) => r.category === category);
    }
    if (typeof severity === "string" && severity) {
      items = items.filter((r) => r.severity === severity);
    }
    if (typeof ns === "string" && ns) {
      items = items.filter((r) => r.namespace === ns);
    }
    res.json({ items });
  });

  router.get("/api/v1/recommendations/:id", (req, res) => {
    const item = collector.getState().recommendations.find((r) => r.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(item);
  });

  router.post("/api/v1/refresh", async (_req, res) => {
    const state = await collector.refresh();
    res.json({
      summary: state.summary,
      recommendations: state.recommendations.length,
      alerts: state.alerts.length,
    });
  });

  router.get("/api/v1/snapshots", (req, res) => {
    const limit = Number(req.query.limit ?? 20);
    res.json({ items: store.list(Number.isFinite(limit) ? limit : 20) });
  });

  router.get("/api/v1/snapshots/:id", (req, res) => {
    const snap = store.get(req.params.id);
    if (!snap) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(snap);
  });

  return router;
}
