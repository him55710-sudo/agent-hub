#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

if [[ ${1-} == --help && $# == 1 ]]; then
  printf '%s\n' 'Run sudo bash scripts/linux/Install-AgentBroker.sh on the prepared Ubuntu Agent Hub VM.' \
    'Creates a socket-only PostgreSQL cluster and local Agent Hub credentials. Keeps the current worker running.'
  exit 0
fi

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 && $EUID == 0 ]] || fail 'Run the broker setup with sudo.'
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && ( $VERSION_ID == 22.04 || $VERSION_ID == 24.04 ) ]] || fail 'Use Ubuntu 22.04 or 24.04.'
id agenthub >/dev/null 2>&1 && [[ -x /usr/bin/node && -f /etc/systemd/system/agent-hub.service ]] \
  || fail 'Prepare the Agent Hub systemd service first.'

exec 9>/run/lock/agent-hub-broker-install.lock
flock -n 9 || fail 'Another broker setup is already running.'
if ! command -v pg_lsclusters >/dev/null || ! command -v psql >/dev/null ||
    ! compgen -G '/usr/lib/postgresql/*/bin/postgres' >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends postgresql
fi

cluster=agenthub
port=54329
socket=/var/run/postgresql
mapfile -t existing < <(pg_lsclusters -h | awk -v name="$cluster" '$2 == name {print $1}')
[[ ${#existing[@]} -le 1 ]] || fail 'More than one Agent Hub cluster exists. Select the intended existing cluster first.'
if [[ ${#existing[@]} == 1 ]]; then
  version=${existing[0]}
else
  version=$(printf '%s\n' /usr/lib/postgresql/*/bin/postgres | sed -nE 's|^/usr/lib/postgresql/([0-9]+)/bin/postgres$|\1|p' | sort -n | tail -n 1)
fi
[[ $version =~ ^[0-9]+$ && $version -ge 14 && -x /usr/lib/postgresql/$version/bin/postgres ]] \
  || fail 'Install an Ubuntu PostgreSQL server package for version 14 or newer.'
conf=/etc/postgresql/$version/$cluster
service=postgresql@$version-$cluster.service
if [[ ${#existing[@]} == 0 ]]; then
  if pg_lsclusters -h | awk -v port="$port" '$3 == port {found=1} END {exit !found}'; then
    fail 'The Agent Hub socket port is already in use by another cluster.'
  fi
  pg_createcluster --locale=C.UTF-8 --encoding=UTF8 --port="$port" --socketdir="$socket" --start-conf=manual "$version" "$cluster" \
    -- --auth-local=peer --auth-host=scram-sha-256
  printf "\n# Agent Hub uses peer authentication via a Unix socket.\nlisten_addresses = ''\n" >> "$conf/postgresql.conf"
  install -m 0640 -o postgres -g postgres /dev/stdin "$conf/pg_hba.conf" <<'HBA'
local all postgres peer
local agent_hub_broker agenthub peer
local all all reject
HBA
  printf '%s\n' auto > "$conf/start.conf"
  install -m 0600 /dev/null "$conf/agent-hub-managed"
fi

[[ -f $conf/agent-hub-managed ]] || fail 'The existing agenthub cluster is managed outside this installer.'
configured_listen=$(runuser -u postgres -- "/usr/lib/postgresql/$version/bin/postgres" -D "$conf" -C listen_addresses)
[[ -z $configured_listen ]] \
  || fail 'The dedicated PostgreSQL cluster must have TCP disabled.'
systemctl daemon-reload
systemctl enable postgresql.service
systemctl start "$service"
psql_flags=(--no-psqlrc --no-password --set=ON_ERROR_STOP=1 --host="$socket" --port="$port")
as_postgres() { runuser -u postgres -- psql "${psql_flags[@]}" "$@"; }

live_listen=$(as_postgres -Atd postgres -c 'SHOW listen_addresses;')
[[ -z $live_listen ]] || fail 'PostgreSQL is listening on TCP.'
as_postgres -qd postgres <<'SQL'
SELECT 'CREATE ROLE agenthub LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenthub') \gexec
SELECT 'CREATE DATABASE agent_hub_broker OWNER postgres'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'agent_hub_broker') \gexec
SQL
[[ $(as_postgres -Atd postgres -c "SELECT 1 FROM pg_authid r WHERE rolname='agenthub' AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls) AND rolpassword IS NULL AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid);") == 1 ]] \
  || fail 'The database role lacks the expected peer-only privileges.'
as_postgres -qd agent_hub_broker <<'SQL'
REVOKE ALL ON DATABASE agent_hub_broker FROM PUBLIC;
GRANT CONNECT ON DATABASE agent_hub_broker TO agenthub;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS hub_broker AUTHORIZATION agenthub;
ALTER ROLE agenthub IN DATABASE agent_hub_broker SET search_path = hub_broker;
SQL
[[ $(runuser -u agenthub -- psql "${psql_flags[@]}" -Atd agent_hub_broker -c "SELECT 1 WHERE current_user='agenthub' AND current_schema()='hub_broker' AND has_schema_privilege('hub_broker','USAGE') AND has_schema_privilege('hub_broker','CREATE');") == 1 ]] \
  || fail 'Agent Hub could not authenticate to its schema through the Unix socket.'

install -d -o agenthub -g agenthub -m 0700 /var/lib/agent-hub/data
install -d -o root -g root -m 0700 /etc/agent-hub
/usr/bin/node --input-type=module - <<'NODE'
import { createHash, randomBytes } from "node:crypto";
import { chownSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const config = "/var/lib/agent-hub/data/broker-connection.json";
const ownerFile = "/etc/agent-hub/broker-owner.token";
const database_url = "postgresql://agenthub@localhost:54329/agent_hub_broker?host=%2Fvar%2Frun%2Fpostgresql";
function privateFile(path, uid) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o077)) throw Error("Invalid private file permissions");
    return readFileSync(path, "utf8");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
}
const data = lstatSync("/var/lib/agent-hub/data");
let token = privateFile(ownerFile, 0)?.trim();
const existing = privateFile(config, data.uid);
if (!token && existing) throw Error("Existing broker configuration requires its original setup");
if (!token) {
  token = randomBytes(32).toString("base64url");
  writeFileSync(ownerFile, token + "\n", { flag: "wx", mode: 0o600 });
}
if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error("Invalid owner credential");
const settings = { database_url, admin_token_sha256: createHash("sha256").update(token).digest("hex") };
if (existing) {
  const old = JSON.parse(existing);
  if (Object.keys(settings).some(key => settings[key] !== old[key])) throw Error("Existing broker configuration requires its original setup");
} else {
  const pending = config + "." + randomBytes(12).toString("hex");
  writeFileSync(pending, JSON.stringify(settings) + "\n", { flag: "wx", mode: 0o600 });
  chownSync(pending, data.uid, data.gid);
  renameSync(pending, config);
}
NODE

dropin=/etc/systemd/system/agent-hub.service.d
install -d -m 0755 "$dropin"
printf '[Unit]\nWants=%s\nAfter=%s\n' "$service" "$service" > "$dropin/30-broker-postgresql.conf"
chmod 0644 "$dropin/30-broker-postgresql.conf"
systemctl daemon-reload
printf '%s\n' 'Agent Hub PostgreSQL is ready on its local Unix socket.' \
  'Start or restart Agent Hub at the planned worker handover and then check /api/agent-broker.'
