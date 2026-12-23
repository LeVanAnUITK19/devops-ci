#!/usr/bin/env bash
set -euo pipefail
# GitHub-hosted Linux x64 only. Verify release assets before extracting.
dest="${RUNNER_TEMP:?}/ci-tools"
mkdir -p "$dest"
fetch() {
  curl --proto '=https' -fsSL --retry 3 "$1" -o "$dest/$2.tgz"
  echo "$3  $dest/$2.tgz" | sha256sum -c -
  tar xzf "$dest/$2.tgz" -C "$dest" "$2"
}
for tool in "$@"; do
  case "$tool" in
    trivy) fetch https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz trivy c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6 ;;
    gitleaks) fetch https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz gitleaks 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
    actionlint) fetch https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz actionlint 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 ;;
    *) exit 1 ;;
  esac
done
echo "$dest" >> "$GITHUB_PATH"
