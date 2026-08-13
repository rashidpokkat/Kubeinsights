// Jenkins pipeline: build images → push GitLab Container Registry → package & publish Helm chart
// Configure Jenkins credentials:
//   - gitlab-registry  (Username/Password for GitLab deploy token or project access token)
//   - gitlab-api-token (Secret text: GitLab Project Access Token with api + write_registry + write_package_registry)
// Job parameters / env (set in Jenkins or Multibranch):
//   GITLAB_HOST, GITLAB_PROJECT_PATH, GITLAB_PROJECT_ID, IMAGE_REGISTRY

pipeline {
  agent any

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  parameters {
    string(name: 'CHART_VERSION', defaultValue: '', description: 'Override chart version (empty = Chart.yaml / git tag)')
    string(name: 'APP_VERSION', defaultValue: '', description: 'Override image/app version (empty = BUILD_NUMBER or git tag)')
    booleanParam(name: 'PUBLISH_HELM', defaultValue: true, description: 'Publish Helm chart to GitLab Package Registry')
    booleanParam(name: 'PUSH_IMAGES', defaultValue: true, description: 'Build and push Docker images')
  }

  environment {
    // Override these in the Jenkins job environment
    GITLAB_HOST         = "${env.GITLAB_HOST ?: 'gitlab.com'}"
    GITLAB_PROJECT_PATH = "${env.GITLAB_PROJECT_PATH ?: 'your-group/kub-insights'}"
    GITLAB_PROJECT_ID   = "${env.GITLAB_PROJECT_ID ?: '0'}"
    HELM_CHANNEL        = "${env.HELM_CHANNEL ?: 'stable'}"
    // registry.gitlab.com/<group>/<project>
    IMAGE_REGISTRY      = "${env.IMAGE_REGISTRY ?: "registry.${env.GITLAB_HOST ?: 'gitlab.com'}/${env.GITLAB_PROJECT_PATH ?: 'your-group/kub-insights'}"}"
  }

  stages {
    stage('Checkout') {
      steps {
        checkout scm
        script {
          env.GIT_SHA = sh(script: 'git rev-parse --short HEAD', returnStdout: true).trim()
          def chartVer = params.CHART_VERSION?.trim()
          if (!chartVer) {
            chartVer = sh(script: "grep '^version:' charts/kub-insights/Chart.yaml | awk '{print \$2}' | tr -d '\"'", returnStdout: true).trim()
          }
          def appVer = params.APP_VERSION?.trim()
          if (!appVer) {
            if (env.TAG_NAME) {
              appVer = env.TAG_NAME.replaceAll(/^v/, '')
              chartVer = appVer
            } else if (env.BRANCH_NAME == 'main' || env.BRANCH_NAME == 'master') {
              appVer = "${chartVer}.${env.BUILD_NUMBER}"
            } else {
              appVer = env.GIT_SHA
            }
          }
          env.CHART_VERSION = chartVer
          env.APP_VERSION = appVer
          env.API_IMAGE = "${env.IMAGE_REGISTRY}/api:${env.APP_VERSION}"
          env.WEB_IMAGE = "${env.IMAGE_REGISTRY}/web:${env.APP_VERSION}"
          echo "Chart ${env.CHART_VERSION} / App ${env.APP_VERSION}"
          echo "API image ${env.API_IMAGE}"
          echo "WEB image ${env.WEB_IMAGE}"
        }
      }
    }

    stage('Build & push images') {
      when { expression { return params.PUSH_IMAGES } }
      steps {
        withCredentials([usernamePassword(credentialsId: 'gitlab-registry', usernameVariable: 'REG_USER', passwordVariable: 'REG_PASS')]) {
          sh '''
            set -euo pipefail
            echo "$REG_PASS" | docker login "registry.${GITLAB_HOST}" -u "$REG_USER" --password-stdin

            docker build -t "${API_IMAGE}" -t "${IMAGE_REGISTRY}/api:latest" ./api
            docker build -t "${WEB_IMAGE}" -t "${IMAGE_REGISTRY}/web:latest" ./web

            docker push "${API_IMAGE}"
            docker push "${WEB_IMAGE}"
            docker push "${IMAGE_REGISTRY}/api:latest"
            docker push "${IMAGE_REGISTRY}/web:latest"
          '''
        }
      }
    }

    stage('Package Helm chart') {
      steps {
        sh '''
          set -euo pipefail
          command -v helm >/dev/null || { echo "helm not found on agent"; exit 1; }

          # Stamp chart + default image tags for this build
          sed -i.bak "s/^version:.*/version: ${CHART_VERSION}/" charts/kub-insights/Chart.yaml
          sed -i.bak "s/^appVersion:.*/appVersion: \"${APP_VERSION}\"/" charts/kub-insights/Chart.yaml
          sed -i.bak "s|repository: kubinsights/api|repository: ${IMAGE_REGISTRY}/api|" charts/kub-insights/values.yaml
          sed -i.bak "s|repository: kubinsights/web|repository: ${IMAGE_REGISTRY}/web|" charts/kub-insights/values.yaml
          sed -i.bak "s|tag: \"0.1.0\"|tag: \"${APP_VERSION}\"|" charts/kub-insights/values.yaml

          mkdir -p dist/helm
          helm lint charts/kub-insights
          helm package charts/kub-insights --destination dist/helm --version "${CHART_VERSION}" --app-version "${APP_VERSION}"

          # Also keep a values snippet for GKE installs
          cp charts/kub-insights/values-gke.yaml dist/helm/values-gke.yaml || true
          ls -la dist/helm
        '''
        archiveArtifacts artifacts: 'dist/helm/*', fingerprint: true
      }
    }

    stage('Publish Helm to GitLab') {
      when { expression { return params.PUBLISH_HELM } }
      steps {
        withCredentials([string(credentialsId: 'gitlab-api-token', variable: 'GITLAB_TOKEN')]) {
          sh '''
            set -euo pipefail
            CHART_TGZ="dist/helm/kub-insights-${CHART_VERSION}.tgz"
            test -f "$CHART_TGZ"

            # 1) GitLab Helm package registry (channel = HELM_CHANNEL)
            curl --fail --show-error --request POST \
              --form "chart=@${CHART_TGZ}" \
              --user "gitlab-ci-token:${GITLAB_TOKEN}" \
              "https://${GITLAB_HOST}/api/v4/projects/${GITLAB_PROJECT_ID}/packages/helm/api/${HELM_CHANNEL}/charts"

            # 2) Also publish as Generic Package (easy curl download / Jenkins artifact mirror)
            curl --fail --show-error --request PUT \
              --header "PRIVATE-TOKEN: ${GITLAB_TOKEN}" \
              --upload-file "${CHART_TGZ}" \
              "https://${GITLAB_HOST}/api/v4/projects/${GITLAB_PROJECT_ID}/packages/generic/kub-insights/${CHART_VERSION}/kub-insights-${CHART_VERSION}.tgz"

            echo "Published Helm chart ${CHART_VERSION} to GitLab Package Registry (channel=${HELM_CHANNEL})"
          '''
        }
      }
    }
  }

  post {
    success {
      echo """
      Deploy to GKE:
        helm repo add kub-insights https://${GITLAB_HOST}/api/v4/projects/${GITLAB_PROJECT_ID}/packages/helm/${HELM_CHANNEL}
        helm repo update
        helm upgrade --install kub-insights kub-insights/kub-insights \\
          -n kub-insights --create-namespace \\
          -f charts/kub-insights/values-gke.yaml \\
          --set image.api.repository=${IMAGE_REGISTRY}/api \\
          --set image.api.tag=${APP_VERSION} \\
          --set image.web.repository=${IMAGE_REGISTRY}/web \\
          --set image.web.tag=${APP_VERSION} \\
          --set imagePullSecrets[0].name=gitlab-registry
      """
    }
    always {
      sh 'docker logout "registry.${GITLAB_HOST}" || true'
    }
  }
}
