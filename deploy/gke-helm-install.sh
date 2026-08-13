#!/usr/bin/env bash
# Deploy Kub Insights to GKE from GitLab Helm Package Registry.
# Prerequisites:
#   - gcloud auth + kubectl context pointing at your GKE cluster
#   - helm 3.x
#   - GitLab deploy/project token with read_api + read_registry (and read_package_registry)
#
# Required env:
#   GITLAB_HOST          e.g. gitlab.com
#   GITLAB_PROJECT_ID    numeric project id
#   GITLAB_TOKEN         project/group access token or deploy token
#   IMAGE_REGISTRY       e.g. registry.gitlab.com/my-group/kub-insights
#   APP_VERSION          image tag / chart app version
#
# Optional:
#   HELM_CHANNEL=stable
#   RELEASE=kub-insights
#   NAMESPACE=kub-insights
#   CHART_VERSION=       (defaults to APP_VERSION)
#   PROMETHEUS_URL=

set -euo pipefail

GITLAB_HOST="${GITLAB_HOST:?set GITLAB_HOST}"
GITLAB_PROJECT_ID="${GITLAB_PROJECT_ID:?set GITLAB_PROJECT_ID}"
GITLAB_TOKEN="${GITLAB_TOKEN:?set GITLAB_TOKEN}"
IMAGE_REGISTRY="${IMAGE_REGISTRY:?set IMAGE_REGISTRY}"
APP_VERSION="${APP_VERSION:?set APP_VERSION}"
HELM_CHANNEL="${HELM_CHANNEL:-stable}"
RELEASE="${RELEASE:-kub-insights}"
NAMESPACE="${NAMESPACE:-kub-insights}"
CHART_VERSION="${CHART_VERSION:-$APP_VERSION}"
PROMETHEUS_URL="${PROMETHEUS_URL:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VALUES_GKE="${ROOT}/charts/kub-insights/values-gke.yaml"

echo "==> Ensuring namespace ${NAMESPACE}"
kubectl get ns "${NAMESPACE}" >/dev/null 2>&1 || kubectl create namespace "${NAMESPACE}"

echo "==> Ensuring gitlab-registry pull secret (skip if exists)"
if ! kubectl -n "${NAMESPACE}" get secret gitlab-registry >/dev/null 2>&1; then
  kubectl -n "${NAMESPACE}" create secret docker-registry gitlab-registry \
    --docker-server="registry.${GITLAB_HOST}" \
    --docker-username="${GITLAB_REGISTRY_USER:-gitlab-ci-token}" \
    --docker-password="${GITLAB_TOKEN}" \
    --docker-email="ci@${GITLAB_HOST}"
fi

REPO_URL="https://${GITLAB_HOST}/api/v4/projects/${GITLAB_PROJECT_ID}/packages/helm/${HELM_CHANNEL}"

echo "==> Adding Helm repo kub-insights (${REPO_URL})"
helm repo add kub-insights "${REPO_URL}" \
  --username "gitlab-ci-token" \
  --password "${GITLAB_TOKEN}" \
  --force-update
helm repo update kub-insights

EXTRA_SET=()
if [[ -n "${PROMETHEUS_URL}" ]]; then
  EXTRA_SET+=(--set "config.prometheusUrl=${PROMETHEUS_URL}")
fi

echo "==> helm upgrade --install ${RELEASE} (chart ${CHART_VERSION}, images ${APP_VERSION})"
helm upgrade --install "${RELEASE}" kub-insights/kub-insights \
  --version "${CHART_VERSION}" \
  -n "${NAMESPACE}" --create-namespace \
  -f "${VALUES_GKE}" \
  --set "image.api.repository=${IMAGE_REGISTRY}/api" \
  --set "image.api.tag=${APP_VERSION}" \
  --set "image.web.repository=${IMAGE_REGISTRY}/web" \
  --set "image.web.tag=${APP_VERSION}" \
  --set "imagePullSecrets[0].name=gitlab-registry" \
  "${EXTRA_SET[@]}" \
  --wait --timeout 5m

echo "==> Done. Port-forward UI:"
echo "    kubectl -n ${NAMESPACE} port-forward svc/${RELEASE}-web 8088:80"
echo "    open http://localhost:8088"
