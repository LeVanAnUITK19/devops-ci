#!/usr/bin/env bash
set -euo pipefail
# Load the exact archive scanned in the build job. No application code runs here.
sha256sum --check image.sha256
docker load --input image.tar
repository="ghcr.io/${GITHUB_REPOSITORY,,}-$SERVICE"
image="$repository:$GITHUB_SHA"
docker tag "local/$SERVICE:$GITHUB_SHA" "$image"
echo "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
trap 'docker logout ghcr.io >/dev/null' EXIT
docker push "$image"
digest=$(docker inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image" | grep -F "$repository@" | head -1)
[[ "$digest" =~ @sha256:[a-f0-9]{64}$ ]] || exit 1
printf '%s\n' "$digest" > "$SERVICE.txt"
echo "Published $digest" >> "$GITHUB_STEP_SUMMARY"
