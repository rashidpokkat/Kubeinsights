# Deploy Kub Insights to GKE (Jenkins + GitLab)

This repo is set up so **Jenkins builds images**, **publishes the Helm chart to GitLab Package Registry**, and you install on **GKE** with a normal `helm repo add` + `helm upgrade --install`.

```mermaid
flowchart LR
  GitLabRepo[GitLab repo] --> Jenkins
  Jenkins --> Registry[GitLab Container Registry]
  Jenkins --> HelmPkg[GitLab Helm Package Registry]
  HelmPkg --> GKE
  Registry --> GKE
```

## GitLab CI (MR packages)

[`.gitlab-ci.yml`](../.gitlab-ci.yml) publishes on every MR and on main/tags:

| Trigger | Images | Helm channel | Chart version example |
|---------|--------|--------------|------------------------|
| Merge request | `api:0.1.0-mr.12.45`, `api:mr-12` | `devel` | `0.1.0-mr.<iid>.<pipeline>` |
| `main` / default branch | versioned + `latest` | `stable` | `0.1.0.<pipeline>` |
| Tag `v0.2.0` | `0.2.0` + `latest` | `stable` | `0.2.0` |

MR preview install:

```bash
helm repo add kub-insights \
  "https://gitlab.com/api/v4/projects/<PROJECT_ID>/packages/helm/devel" \
  --username gitlab-ci-token --password <TOKEN>
helm repo update
helm search repo kub-insights --devel
helm upgrade --install kub-insights kub-insights/kub-insights \
  --version 0.1.0-mr.<iid>.<pipeline> \
  -n kub-insights --create-namespace \
  -f charts/kub-insights/values-gke.yaml
```

Ensure **Settings → Packages & Registries → Package Registry** is enabled, and CI job token can write packages.

## One-time Jenkins setup

1. Create Jenkins credentials:
   - `gitlab-registry` — Username/Password (Deploy Token with `read_registry` + `write_registry`)
   - `gitlab-api-token` — Secret text (Project Access Token with `api`, `write_registry`, `write_package_registry`)
2. Set job environment variables:
   - `GITLAB_HOST` — e.g. `gitlab.com` or your self-hosted host
   - `GITLAB_PROJECT_PATH` — e.g. `my-group/kub-insights`
   - `GITLAB_PROJECT_ID` — numeric project ID (Settings → General)
   - `IMAGE_REGISTRY` — e.g. `registry.gitlab.com/my-group/kub-insights`
3. Agent needs: `docker`, `helm`, `curl`, `git`
4. Point a Pipeline job at this repo’s [`Jenkinsfile`](../Jenkinsfile)

Pipeline outputs:
- Images: `$IMAGE_REGISTRY/api:<version>`, `$IMAGE_REGISTRY/web:<version>`
- Helm chart in GitLab Package Registry (channel `stable` by default)
- Same `.tgz` as a Generic Package + Jenkins archived artifact under `dist/helm/`

## One-time GKE prep

```bash
gcloud container clusters get-credentials <CLUSTER> --zone <ZONE> --project <PROJECT>

# metrics-server is usually already on GKE; verify:
kubectl -n kube-system get deploy metrics-server
```

## Install / upgrade on GKE

### Option A — Helm repo (recommended)

```bash
export GITLAB_HOST=gitlab.com
export GITLAB_PROJECT_ID=12345678
export GITLAB_TOKEN=<project-or-deploy-token>
export IMAGE_REGISTRY=registry.gitlab.com/my-group/kub-insights
export APP_VERSION=0.1.0          # build version from Jenkins
export CHART_VERSION=0.1.0
# export PROMETHEUS_URL=http://prometheus-server.monitoring.svc:80

chmod +x deploy/gke-helm-install.sh
./deploy/gke-helm-install.sh
```

### Option B — Manual helm commands

```bash
helm repo add kub-insights \
  "https://${GITLAB_HOST}/api/v4/projects/${GITLAB_PROJECT_ID}/packages/helm/stable" \
  --username gitlab-ci-token --password "${GITLAB_TOKEN}"

helm repo update

kubectl create namespace kub-insights --dry-run=client -o yaml | kubectl apply -f -

kubectl -n kub-insights create secret docker-registry gitlab-registry \
  --docker-server=registry.${GITLAB_HOST} \
  --docker-username=gitlab-ci-token \
  --docker-password="${GITLAB_TOKEN}" \
  --docker-email=ci@${GITLAB_HOST} \
  --dry-run=client -o yaml | kubectl apply -f -

helm upgrade --install kub-insights kub-insights/kub-insights \
  --version "${CHART_VERSION}" \
  -n kub-insights --create-namespace \
  -f charts/kub-insights/values-gke.yaml \
  --set image.api.repository=${IMAGE_REGISTRY}/api \
  --set image.api.tag=${APP_VERSION} \
  --set image.web.repository=${IMAGE_REGISTRY}/web \
  --set image.web.tag=${APP_VERSION} \
  --set imagePullSecrets[0].name=gitlab-registry \
  --wait
```

### Option C — Install Jenkins artifact `.tgz` directly

Download the chart from Jenkins artifacts or GitLab Generic Packages, then:

```bash
helm upgrade --install kub-insights ./kub-insights-0.1.0.tgz \
  -n kub-insights --create-namespace \
  -f charts/kub-insights/values-gke.yaml \
  --set image.api.repository=${IMAGE_REGISTRY}/api \
  --set image.api.tag=${APP_VERSION} \
  --set image.web.repository=${IMAGE_REGISTRY}/web \
  --set image.web.tag=${APP_VERSION} \
  --set imagePullSecrets[0].name=gitlab-registry
```

## Verify

```bash
kubectl -n kub-insights get pods,svc
kubectl -n kub-insights port-forward svc/kub-insights-web 8088:80
# open http://localhost:8088
```

## Notes for GKE

- Chart is **read-only** (no cluster mutations).
- `values-gke.yaml` ignores `gke-managed-system` / `gmp-system` namespaces and uses `standard-rwo` storage.
- PVC usage % needs Prometheus volume metrics; CPU/memory works with Metrics Server alone.
- Enable Ingress later with `--set ingress.enabled=true` and your GKE Ingress / Gateway setup.
