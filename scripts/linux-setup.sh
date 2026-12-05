#!/usr/bin/env bash
# Chaîne de construction Linux d'iBox dans WSL Ubuntu 22.04 (docs/STEAMDECK.md §9.2), une fois, en root.
# Depuis PowerShell : wsl --install -d Ubuntu-22.04 --no-launch, puis
#   wsl -d Ubuntu-22.04 -u root -- bash -lc "tr -d '\r' < /mnt/c/<dépôt>/scripts/linux-setup.sh > /root/s.sh && bash /root/s.sh"
# et enfin scripts/linux-media.sh (FFmpeg LGPL, greffons GStreamer sans GPL).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q build-essential curl wget file rsync git pkg-config ca-certificates gnupg xz-utils \
  libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev patchelf \
  libxdo-dev libasound2-dev libudev-dev libpulse-dev \
  gstreamer1.0-libav gstreamer1.0-plugins-bad gstreamer1.0-plugins-good gstreamer1.0-plugins-base \
  libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev libgstreamer-plugins-bad1.0-dev >/dev/null
echo "paquets : ok"
# Node 24 (même version majeure que Windows), dépôt officiel NodeSource
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -q && apt-get install -y -q nodejs >/dev/null
fi
echo "node : $(node -v)"
# Rust stable (rustup officiel)
if [ ! -f "$HOME/.cargo/env" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
fi
. "$HOME/.cargo/env"
echo "rust : $(rustc --version)"
