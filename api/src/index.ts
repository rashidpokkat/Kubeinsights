import express from "express";
import cors from "cors";
import { loadConfig } from "./config.js";
import { authMiddleware } from "./auth/middleware.js";
import { SnapshotStore } from "./store/snapshots.js";
import { SettingsStore } from "./store/settings.js";
import { Collector } from "./collector.js";
import { buildRoutes } from "./routes/api.js";

async function main() {
  const config = loadConfig();
  if (!config.demoMode && !process.env.KUBERNETES_SERVICE_HOST && !process.env.KUBECONFIG) {
    console.log(JSON.stringify({ msg: "starting", note: "will use demo data if cluster unreachable" }));
  }

  const store = new SnapshotStore(config.dataDir, config.retentionDays);
  const settings = new SettingsStore(config.dataDir, config.ignoreNamespaces, config.retentionDays);
  // Prefer persisted retention override when present
  store.setRetentionDays(settings.getRetentionDays());
  const collector = new Collector(config, store, settings);
  collector.start();

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(authMiddleware(config.authToken));
  app.use(buildRoutes(collector, store));

  app.listen(config.port, () => {
    console.log(
      JSON.stringify({
        msg: "listening",
        port: config.port,
        demoMode: config.demoMode,
        prometheusUrl: config.prometheusUrl,
        authEnabled: Boolean(config.authToken),
        ignoredNamespaces: settings.getIgnoredNamespaces(),
        retentionDays: store.getRetentionDays(),
        pvcAlertThresholdPct: config.pvcAlertThresholdPct,
        nodeAlertThresholdPct: config.nodeAlertThresholdPct,
        restartAlertThreshold: config.restartAlertThreshold,
      })
    );
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
