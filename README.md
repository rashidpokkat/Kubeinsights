# Kub Insights

Observe-and-recommend platform for Kubernetes cost optimization on **EKS / GKE / AKS**.

Kub Insights inventories workloads and nodes, reads utilization (Prometheus or Metrics Server), and produces ranked recommendations for:

- CPU/memory **rightsizing** and **over-allocated requests/limits**
- **Failed / Pending / CrashLoopBackOff** pods (highlighted)
- **Pod restart** highlights (default threshold: 3+)
- **PVC storage** alerts when usage ≥ **80%**
- **Node usage** alerts when CPU or memory ≥ **80%**
- **Ignore namespaces** (excluded from all observability)
- Light **traffic** hints (when Prometheus has ingress/mesh metrics)
- Rough **$ savings** estimates from public instance prices

**Read-only:** the app never mutates the cluster. Export `kubectl` / YAML and apply yourself.

> Backend is TypeScript/Node (`@kubernetes/client-node`) so the project runs without a local Go toolchain. Behavior matches the planned Go API.

## Quick start (demo mode)

```bash
# API
cd api
npm install
set DEMO_MODE=true   # PowerShell: $env:DEMO_MODE="true"
npm run dev

# UI (another terminal)
cd web
npm install
npm run dev
```

Open http://localhost:5173 — demo cluster data and recommendations load automatically.

## In-cluster install (same cluster)

See **[deploy/GKE.md](deploy/GKE.md)** for the Jenkins → GitLab registry/Helm packages → GKE flow.

### Quick local chart install

1. Ensure **metrics-server** is installed (or set `config.prometheusUrl`).
2. Build and push images, then install the Helm chart:

```bash
docker build -t your-registry/kub-insights-api:0.1.0 ./api
docker build -t your-registry/kub-insights-web:0.1.0 ./web
docker push your-registry/kub-insights-api:0.1.0
docker push your-registry/kub-insights-web:0.1.0

helm install kub-insights ./charts/kub-insights \
  -n kub-insights --create-namespace \
  --set image.api.repository=your-registry/kub-insights-api \
  --set image.web.repository=your-registry/kub-insights-web \
  --set config.prometheusUrl=http://prometheus-server.monitoring.svc:80
```

### Jenkins + GitLab (recommended for GKE)

1. Run the [`Jenkinsfile`](Jenkinsfile) **or** push an MR and let [`.gitlab-ci.yml`](.gitlab-ci.yml) publish images + Helm packages.
2. On GKE:

```bash
# After merge (stable channel)
helm repo add kub-insights \
  "https://gitlab.com/api/v4/projects/<PROJECT_ID>/packages/helm/stable" \
  --username gitlab-ci-token --password <TOKEN>
helm repo update
./deploy/gke-helm-install.sh

# MR preview (devel channel)
helm repo add kub-insights-devel \
  "https://gitlab.com/api/v4/projects/<PROJECT_ID>/packages/helm/devel" \
  --username gitlab-ci-token --password <TOKEN>
```

3. Port-forward the UI:

```bash
kubectl -n kub-insights port-forward svc/kub-insights-web 8088:80
```

### RBAC

The chart installs a **read-only** `ClusterRole` (`get/list/watch` only). No create/update/patch/delete.

### Optional UI auth

```bash
helm upgrade kub-insights ./charts/kub-insights -n kub-insights \
  --set config.authToken=replace-me
```

Enter the token in the UI (Bearer / `x-api-token`).

## API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/healthz` | Liveness |
| GET | `/readyz` | Readiness |
| GET | `/api/v1/summary` | Cluster summary + cost |
| GET | `/api/v1/workloads` | Deployments / StatefulSets + usage |
| GET | `/api/v1/nodes` | Nodes + pricing |
| GET | `/api/v1/recommendations` | Ranked recommendations |
| POST | `/api/v1/refresh` | Force recollect |
| GET | `/api/v1/snapshots` | History |
| GET | `/api/v1/traffic` | Traffic hints |

## Configuration

| Env | Default | Meaning |
|-----|---------|---------|
| `PORT` | `8080` | API port |
| `HEADROOM` | `1.3` | Rightsizing multiplier on usage |
| `REFRESH_SECONDS` | `300` | Collection interval |
| `PROMETHEUS_URL` | empty | Prefer Prometheus; else Metrics Server |
| `IGNORE_NAMESPACES` | `kube-system,kube-public,kube-node-lease` | Excluded from observability |
| `PVC_ALERT_THRESHOLD_PCT` | `80` | PVC usage alert threshold |
| `NODE_ALERT_THRESHOLD_PCT` | `80` | Node CPU/memory alert threshold |
| `RESTART_ALERT_THRESHOLD` | `3` | Pod restart highlight threshold |
| `OVER_ALLOC_THRESHOLD_PCT` | `40` | Flag requests/limits when usage below this % |
| `DATA_RETENTION_DAYS` | `2` | How long to keep snapshot history (min 1) |
| `DEMO_MODE` | `false` | Synthetic multi-cloud demo data |
| `AUTH_TOKEN` | empty | If set, require Bearer token |
| `DATA_DIR` | `./data` | Snapshot + settings storage |

## Architecture

```
UI (React) → API (Express) → K8s API + Metrics Server/Prometheus
                           → static EKS/GKE/AKS price tables
                           → JSON snapshot store
```

Deploy **in the same cluster** under namespace `kub-insights` with resource limits so the advisor cannot starve workloads.
