#!/usr/bin/env bash
# Run on a clean Linux amd64 worker with Docker, no keys and a free loopback port.
set -euo pipefail
cd "$(dirname "$0")/.."
native=
app=
cleanup() {
  if [[ -n "$app" ]]; then docker rm -f "$app" >/dev/null || true; fi
  if [[ -n "$native" ]]; then docker rm -f "$native" >/dev/null || true; fi
}
trap cleanup EXIT
(cd dist && sha256sum -c SHA256SUMS)
native=$(docker run -d ubuntu:24.04 sleep 1800)
docker cp dist/narrator-studio.deb "$native:/tmp/narrator-studio.deb"
docker exec "$native" bash -ec '
  ! command -v narrator-studio
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends /tmp/narrator-studio.deb
  dpkg-query --show narrator-studio nodejs ffmpeg
  command -v narrator-studio
'
docker exec -d -u 65532:65532 "$native" /usr/bin/narrator-studio
docker exec -i -u 65532:65532 "$native" node --input-type=module < packaging/smoke.mjs
docker exec "$native" grep -q '0100007F:43D2 .* 0A ' /proc/net/tcp
docker exec -i -u 65532:65532 "$native" node --input-type=module < packaging/linux-test.mjs
echo 'Ubuntu 24.04: clean install, native loopback and offline checks passed'
docker build --pull -t narrator-studio:tested .
app=$(docker run -d --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=128m -p 127.0.0.1:17362:17362 narrator-studio:tested)
test "$(docker port "$app" 17362/tcp)" = 127.0.0.1:17362
# The host must actually cross the published port.
node packaging/smoke.mjs
docker exec -i "$app" node --input-type=module < packaging/linux-test.mjs
for _ in {1..30}; do
  if [[ $(docker inspect -f '{{.State.Health.Status}}' "$app") == healthy ]]; then break; fi
  sleep 1
done
test "$(docker inspect -f '{{.State.Health.Status}}' "$app")" = healthy
echo 'Docker: mapped host port, non-root, read-only filesystem and HEALTHCHECK passed'
docker image save narrator-studio:tested | gzip -1 > dist/narrator-studio.tar.gz
(cd dist && sha256sum narrator-studio.tar.gz >> SHA256SUMS)
