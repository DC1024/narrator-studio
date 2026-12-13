#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=${1:-0.0.0~dev}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(~(ci[0-9]+|dev))?$ ]] || exit 2
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
# No untracked inputs, credentials, development tools or personal media.
echo '1b4af6d354f78e040064a04a7ad2a5adaf7f3ddc96e5c02f0d55849a57516b15  sample.mp4' | sha256sum -c -
install -d -m 0755 "$root"/{DEBIAN,usr/bin,usr/share/narrator-studio} dist
chmod 0755 "$root"
cat > "$root/DEBIAN/control" <<CONTROL
Package: narrator-studio
Version: $version
Section: video
Priority: optional
Architecture: all
Depends: nodejs (>= 18.19.0), ffmpeg (>= 5), ca-certificates
Maintainer: Narrator Studio contributors <noreply@github.com>
Homepage: https://github.com/DC1024/narrator-studio
Description: Local video narration workbench
 Edit narration timelines and export text in a browser on the same machine.
CONTROL
install -m 0644 server.mjs studio.mjs credential.mjs frames.mjs gemini.mjs \
  timeline.mjs providers.mjs index.html sample.mp4 "$root/usr/share/narrator-studio/"
cat > "$root/usr/bin/narrator-studio" <<'LAUNCH'
#!/bin/sh
exec /usr/bin/node /usr/share/narrator-studio/server.mjs
LAUNCH
chmod 0755 "$root/usr/bin/narrator-studio"
dpkg-deb --root-owner-group -Zxz --build "$root" dist/narrator-studio.deb
dpkg-deb -I dist/narrator-studio.deb
dpkg-deb -c dist/narrator-studio.deb
(cd dist && sha256sum narrator-studio.deb > SHA256SUMS)
