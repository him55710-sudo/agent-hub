#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
  printf '%s\n' 'Usage: sudo bash Install-OracleRedroid.sh [--device cue|pickle|vooy]' \
    'Installs ReDroid 14 with Google Play and a loopback-only ADB endpoint on Ubuntu 22.04/24.04 ARM64.' \
    'Omit --device to use the existing shared Android instance.'
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  usage
  exit 0
fi
container=agenthub-redroid
data_dir=/var/lib/agenthub-redroid/data
adb_serial=127.0.0.1:5555
if [[ $# != 0 ]]; then
  [[ $# == 2 && $1 == --device ]] || { usage >&2; exit 2; }
  case $2 in
    cue) adb_serial=127.0.0.1:15555 ;;
    pickle) adb_serial=127.0.0.1:15556 ;;
    vooy) adb_serial=127.0.0.1:15557 ;;
    *) usage >&2; exit 2 ;;
  esac
  container="$container-$2"
  data_dir="/var/lib/$container/data"
fi
[[ $EUID == 0 ]] || fail 'Run this script with sudo.'
[[ $(uname -m) == aarch64 ]] || fail 'Use an OCI Ampere A1 ARM64 VM.'
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && ( $VERSION_ID == 22.04 || $VERSION_ID == 24.04 ) ]] \
  || fail 'Use Ubuntu 22.04 or 24.04 LTS.'

image=agenthub/redroid:14.0.0-mindthegapps-20250203
base_image=redroid/redroid@sha256:46478a567194aed24cd0877d4434a9e58b534d4aad30931eb21999a52f2ce131
gapps_release=MindTheGapps-14.0.0-arm64-20250203_200051
gapps_sha256=6e1c3616862ce5b33e2b96074f86ae846eb1351a26a980e1ed140f8a7e7a4fd6
adb_port=${adb_serial##*:}
work_dir=

trap 'if [[ -n $work_dir ]]; then rm -rf -- "$work_dir"; fi' EXIT
trap 'printf "Installation failed at line %s.\n" "$LINENO" >&2' ERR
exec 9>/run/lock/agenthub-redroid-install.lock
flock -n 9 || fail 'Another ReDroid installation is running.'

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends adb ca-certificates curl unzip

# Recent ReDroid uses binderfs and memfd on current Ubuntu kernels.
if ! modprobe binder_linux; then
  apt-get install -y --no-install-recommends "linux-modules-extra-$(uname -r)" \
    || fail 'Binder is unavailable for the running kernel. Install a supported Ubuntu kernel, reboot and rerun.'
  modprobe binder_linux
fi
awk '$NF == "binder" { found=1 } END { exit !found }' /proc/filesystems \
  || fail 'The running kernel does not support binderfs.'
printf 'binder_linux\n' >/etc/modules-load.d/agenthub-redroid.conf

if ! command -v docker >/dev/null; then
  # Use Docker's signed upstream packages; older distribution packages do not
  # satisfy the loopback-only publishing requirement below. Never replace an
  # existing Docker installation and its workloads without operator review.
  install -m 0755 -d /etc/apt/keyrings
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'Types: deb\nURIs: https://download.docker.com/linux/ubuntu\nSuites: %s\nComponents: stable\nArchitectures: arm64\nSigned-By: /etc/apt/keyrings/docker.asc\n' \
    "$VERSION_CODENAME" >/etc/apt/sources.list.d/agenthub-docker.sources
  apt-get update
  apt-get install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-buildx-plugin
fi
systemctl enable --now docker.service
docker_local() {
  docker --host unix:///var/run/docker.sock "$@"
}
docker_version=$(docker_local version --format '{{.Server.Version}}')
dpkg --compare-versions "$docker_version" ge 28.0.0 \
  || fail 'Upgrade Docker Engine to 28.0.0 or later for localhost-only port publishing.'

inspect_format='{{.State.Running}}|{{.Config.Image}}|{{.HostConfig.NetworkMode}}|{{.HostConfig.RestartPolicy.Name}}|{{json .HostConfig.PortBindings}}|{{range .Mounts}}{{.Source}}:{{.Destination}};{{end}}'
if current_config=$(docker_local container inspect --format "$inspect_format" "$container" 2>/dev/null); then
  expected_config="$image"'|bridge|unless-stopped|{"5555/tcp":[{"HostIp":"127.0.0.1","HostPort":"'"$adb_port"'"}]}|'"$data_dir:/data;"
  [[ ${current_config#*|} == "$expected_config" ]] \
    || fail "The existing $container container has different settings. Review it before rerunning."
  if [[ $current_config == false\|* ]]; then
    docker_local start "$container" >/dev/null
  fi
else
  if ! docker_local image inspect "$image" >/dev/null 2>&1; then
    docker_local buildx version >/dev/null || fail 'Install Docker Buildx to build the ReDroid image.'
    printf 'Downloading and verifying MindTheGapps for Android 14 ARM64...\n'
    work_dir=$(mktemp -d)
    curl --fail --silent --show-error --location --retry 3 \
      --output "$work_dir/gapps.zip" \
      "https://github.com/MindTheGapps/14.0.0-arm64/releases/download/$gapps_release/$gapps_release.zip"
    printf '%s  %s\n' "$gapps_sha256" "$work_dir/gapps.zip" | sha256sum --check --status \
      || fail 'The MindTheGapps download failed SHA-256 verification.'
    mkdir "$work_dir/build"
    unzip -q "$work_dir/gapps.zip" 'system/*' -d "$work_dir/build"
    printf 'FROM %s\nCOPY system/ /system/\n' "$base_image" >"$work_dir/build/Dockerfile"
    docker_local buildx build --load --platform linux/arm64 --tag "$image" "$work_dir/build"
  fi

  install -d -m 0700 "${data_dir%/data}"
  mkdir -p "$data_dir"
  docker_local run --detach --name "$container" --restart unless-stopped --privileged \
    --network bridge --publish "$adb_serial:5555/tcp" \
    --log-driver local --log-opt max-size=10m --log-opt max-file=3 \
    --mount "type=bind,source=$data_dir,target=/data" "$image" \
    androidboot.redroid_gpu_mode=guest androidboot.use_memfd=1 ro.setupwizard.mode=DISABLED
fi

printf 'Waiting for Android to boot...\n'
deadline=$((SECONDS + 300))
while (( SECONDS < deadline )); do
  timeout 5 adb connect "$adb_serial" >/dev/null 2>&1 || true
  boot=$(timeout 5 adb -s "$adb_serial" shell getprop sys.boot_completed 2>/dev/null || true)
  if [[ ${boot//$'\r'/} == 1 ]]; then
    for package in com.android.vending com.google.android.gms; do
      apk=$(timeout 10 adb -s "$adb_serial" shell pm path "$package" 2>/dev/null || true)
      [[ $apk == package:* ]] || fail "Android started but $package is not available."
    done
    printf 'Android and Google Play are ready. ADB: %s (VM loopback).\n' "$adb_serial"
    exit 0
  fi
  sleep 3
done

fail "Android did not finish booting. Check: sudo docker logs --tail 100 $container"
