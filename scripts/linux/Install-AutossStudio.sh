#!/usr/bin/env bash
set -euo pipefail

source_dir="$(realpath -- "${1:?Pass the extracted AUTOSS source directory}")"
install_dir=/opt/autoss-studio
node_version=v24.22.3
case "$(uname -m)" in
  x86_64) node_arch=x64 ;;
  aarch64) node_arch=arm64 ;;
  *) printf 'Unsupported architecture\n' >&2; exit 1 ;;
esac
node_package="node-${node_version}-linux-${node_arch}"
node_dir="/opt/$node_package"

test "$(id -u)" -eq 0
test -f "$source_dir/dashboard/package-lock.json"
test -f "$source_dir/scripts/studio-runner.mjs"
test -f "$source_dir/scripts/linux/autoss-studio.service"
if systemctl is-active --quiet autoss-studio; then
  printf 'An AUTOSS Studio service is already running.\n' >&2
  exit 1
fi

if ! test -x "$node_dir/bin/node"; then
  scratch="$(mktemp -d)"
  trap 'rm -rf -- "$scratch"' EXIT
  curl --fail --silent --show-error --location "https://nodejs.org/dist/$node_version/SHASUMS256.txt" -o "$scratch/SHASUMS256.txt"
  curl --fail --silent --show-error --location "https://nodejs.org/dist/$node_version/$node_package.tar.xz" -o "$scratch/$node_package.tar.xz"
  (cd "$scratch" && awk -v file="$node_package.tar.xz" '$2 == file { print; found=1 } END { if (!found) exit 1 }' SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$scratch/$node_package.tar.xz" -C /opt
fi

# Next.js compilation is transient. Keep an on-disk fallback for small cloud instances.
build_swap=/var/lib/autoss-studio-build.swap
if [ "$(awk '/MemTotal:/ { print $2 }' /proc/meminfo)" -lt 2048000 ] && ! swapon --show --noheadings | grep -q .; then
  if ! test -f "$build_swap"; then
    (umask 077; fallocate -l 2G "$build_swap")
    mkswap "$build_swap"
  fi
  swapon "$build_swap"
  trap 'swapoff "$build_swap"; if [ -n "${scratch:-}" ]; then rm -rf -- "$scratch"; fi' EXIT
fi

if ! id autoss-studio >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /var/lib/autoss-studio --shell /usr/sbin/nologin autoss-studio
fi
install -d -m 0700 -o autoss-studio -g autoss-studio /var/lib/autoss-studio
install -d "$install_dir/dashboard" "$install_dir/scripts"
cp -a "$source_dir/dashboard/." "$install_dir/dashboard/"
install -m 0644 "$source_dir/scripts/studio-runner.mjs" "$install_dir/scripts/studio-runner.mjs"
chown -R autoss-studio:autoss-studio "$install_dir"
(
  cd "$install_dir/dashboard"
  runuser -u autoss-studio -- env PATH="$node_dir/bin:$PATH" HOME=/var/lib/autoss-studio NEXT_TELEMETRY_DISABLED=1 npm ci --no-audit --no-fund
  runuser -u autoss-studio -- env PATH="$node_dir/bin:$PATH" HOME=/var/lib/autoss-studio NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1024 npm run build
)

if ! test -e /etc/autoss-studio.env; then
  (umask 077; printf 'NEXTAUTH_URL=http://127.0.0.1:39251\nNEXTAUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > /etc/autoss-studio.env)
fi
install -m 0644 "$source_dir/scripts/linux/autoss-studio.service" /etc/systemd/system/autoss-studio.service
install -d /etc/systemd/system/autoss-studio.service.d
printf '[Service]\nExecStart=\nExecStart=%s/bin/node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 39251\n' "$node_dir" \
  > /etc/systemd/system/autoss-studio.service.d/node-runtime.conf
systemctl daemon-reload
systemctl enable --now autoss-studio
