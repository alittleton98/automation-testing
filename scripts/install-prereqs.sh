#!/usr/bin/env bash
# Installs what this project needs on a Linux server. Safe to run again: what is already there is left alone.
#
#   sudo bash scripts/install-prereqs.sh                  Docker Engine and the Compose plugin (for scripts/up.sh)
#   sudo bash scripts/install-prereqs.sh --native         Node, pnpm and Postgres (for systemd, without Docker)
#   bash scripts/install-prereqs.sh --check [--native]    says what is missing, changes nothing
#
#   --docker-group   also lets the user who ran sudo use docker without sudo. That is the same as giving them root.
#
# Debian, Ubuntu, Fedora, and RHEL and its relatives (Alma, Rocky, CentOS Stream), on x86-64 and arm64.
# It never removes a package, drops a database, or changes a password that is already set.
set -euo pipefail

NODE_MAJOR=22
PNPM_VERSION=9.12.0
ENV_FILE=/etc/keeper.env
MODE=docker CHECK=0 GROUP=0

say() { printf '==> %s\n' "$*"; }
die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}
have() { command -v "$1" >/dev/null 2>&1; }
# sudo can leave these off the PATH.
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

for arg in "$@"; do
  case "$arg" in
    --native) MODE=native ;;
    --docker) MODE=docker ;;
    --check) CHECK=1 ;;
    --docker-group) GROUP=1 ;;
    -h | --help)
      sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"
      exit 0
      ;;
    *) die "unknown option $arg (see --help)" ;;
  esac
done

# ---------- what is there ----------
has_compose() { have docker && docker compose version >/dev/null 2>&1; }
daemon_up() { docker info >/dev/null 2>&1; }
# The systemd units run /usr/bin/node, so that is the one that has to be new enough.
node_ok() { [ -x /usr/bin/node ] && [ "$(/usr/bin/node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; }
pnpm_ok() { have pnpm && [ "$(cd / && pnpm --version 2>/dev/null)" = "$PNPM_VERSION" ]; }
user_ok() { id -u keeper >/dev/null 2>&1; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | head -1; }
# The address is handed over in the environment, so the password is never in the process list.
db_ok() { PGCONNECT_TIMEOUT=5 PGDATABASE="" bash -c 'psql -w "$KEEPER_URL" -tAc "select 1"' >/dev/null 2>&1; }
databases_ok() {
  have psql && [ -r "$ENV_FILE" ] || return 1
  KEEPER_URL="$(env_value DATABASE_URL)" db_ok && KEEPER_URL="$(env_value AUTH_DATABASE_URL)" db_ok
}

check() {
  local missing=0
  report() {
    if "${@:2}"; then echo "ok       $1"; else
      echo "MISSING  $1"
      missing=1
    fi
  }
  report 'curl' have curl
  report 'git' have git
  if [ "$MODE" = docker ]; then
    report 'Docker Engine with the Compose plugin' has_compose
    report 'Docker running, and usable by this user' daemon_up
  else
    report 'Node 20 or later at /usr/bin/node' node_ok
    report "pnpm $PNPM_VERSION" pnpm_ok
    report 'the keeper user' user_ok
    report "Postgres, with the two databases in $ENV_FILE (readable by root)" databases_ok
  fi
  return "$missing"
}
if [ "$CHECK" = 1 ]; then
  check
  exit
fi

# ---------- the machine ----------
[ "$(uname -s)" = Linux ] || die 'this is for Linux'
[ "$(id -u)" = 0 ] || die 'run it with sudo (or use --check, which changes nothing)'
[ -r /etc/os-release ] || die 'no /etc/os-release, so the distribution is unknown'
# shellcheck source=/dev/null
. /etc/os-release
case "$(uname -m)" in
  x86_64) NODE_ARCH=x64 ;;
  aarch64 | arm64) NODE_ARCH=arm64 ;;
  *) die "no support for $(uname -m)" ;;
esac
DOCKER_OS=''
for id in ${ID:-} ${ID_LIKE:-}; do
  case "$id" in
    ubuntu | debian | fedora | centos | rhel) DOCKER_OS="$id" && break ;;
  esac
done
# Docker's CentOS packages are the ones for the whole RHEL family.
[ "$DOCKER_OS" = rhel ] && DOCKER_OS=centos
case " ${ID:-} " in *' almalinux '* | *' rocky '*) DOCKER_OS=centos ;; esac
if [ -n "$DOCKER_OS" ] && have apt-get; then
  PM=apt
elif [ -n "$DOCKER_OS" ] && have dnf; then
  PM=dnf
else
  die "no support for ${PRETTY_NAME:-this distribution}"
fi
[ -d /run/systemd/system ] || die 'systemd is not running, and the services here need it'
# While the machine is still starting, starting a service would wait for it, for ever if the boot is stuck.
timeout 90 systemctl is-system-running --wait >/dev/null 2>&1 || [ $? != 124 ] || die 'the machine has not finished starting. systemctl list-jobs shows what it is waiting for.'

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
REFRESHED=0
install() {
  say "Installing: $*"
  if [ "$PM" = apt ]; then
    if [ "$REFRESHED" = 0 ]; then apt-get update -q && REFRESHED=1; fi
    DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends "$@"
  else
    dnf install -y "$@"
  fi
}
fetch() { curl -fsSL --retry 3 --proto '=https' --max-time 600 "$1" -o "$2" || die "could not download $1"; }

base() {
  local want=()
  # RHEL's minimal images carry curl-minimal, which gives the same command and conflicts with curl.
  have curl || want+=(curl)
  have git || want+=(git)
  have tar || want+=(tar)
  have xz || { [ "$PM" = apt ] && want+=(xz-utils) || want+=(xz); }
  [ -e /etc/ssl/certs/ca-certificates.crt ] || [ "$PM" = dnf ] || want+=(ca-certificates)
  [ "${#want[@]}" = 0 ] || install "${want[@]}"
}

# ---------- Docker ----------
docker_prereqs() {
  if has_compose; then
    say 'Docker and Compose are already here'
  else
    # Never swapped for another build: containers may be running on the one that is here.
    ! have docker || die "a docker command is here ($(command -v docker)) without the Compose plugin. Add the plugin from where that Docker came from (docker-compose-v2 on Ubuntu), or remove it, then run this again."
    local repo="https://download.docker.com/linux/$DOCKER_OS"
    if [ "$PM" = apt ]; then
      local codename="${VERSION_CODENAME:-}"
      [ "$DOCKER_OS" = ubuntu ] && codename="${UBUNTU_CODENAME:-$codename}"
      [ "$DOCKER_OS" = debian ] && codename="${DEBIAN_CODENAME:-$codename}"
      curl -fsI --proto '=https' "$repo/dists/$codename/Release" >/dev/null || die "Docker has no packages for $DOCKER_OS $codename yet (or the network is down)"
      mkdir -p /etc/apt/keyrings
      fetch "$repo/gpg" "$TMP/docker.asc"
      command install -m 0644 "$TMP/docker.asc" /etc/apt/keyrings/docker.asc
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] $repo $codename stable" >/etc/apt/sources.list.d/docker.list
      REFRESHED=0
    else
      fetch "$repo/docker-ce.repo" /etc/yum.repos.d/docker-ce.repo
    fi
    install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  daemon_up || systemctl enable --now docker || die 'Docker did not start: journalctl -u docker'
  daemon_up || die 'Docker is installed and does not answer: journalctl -u docker'
  if [ "$GROUP" = 1 ]; then
    [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ] || die '--docker-group is for a user running this through sudo'
    usermod -aG docker "$SUDO_USER"
    say "$SUDO_USER can use docker after signing in again"
  fi
}

# ---------- Node, pnpm, Postgres ----------
node_prereq() {
  if node_ok; then
    say "Node $(/usr/bin/node --version) is already here"
    return
  fi
  [ ! -e /usr/bin/node ] || die "/usr/bin/node is $(/usr/bin/node --version), and this needs 20 or later. Upgrade it, then run this again."
  local base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x" file
  fetch "$base/SHASUMS256.txt" "$TMP/SHASUMS256.txt"
  file="$(grep -o "node-v[0-9.]*-linux-$NODE_ARCH\.tar\.xz" "$TMP/SHASUMS256.txt" | head -1)"
  [ -n "$file" ] || die 'nodejs.org lists no build for this machine'
  say "Installing ${file%.tar.xz}"
  fetch "$base/$file" "$TMP/$file"
  (cd "$TMP" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet -) || die 'the Node download does not match its checksum'
  mkdir -p /opt/keeper-node
  tar -xJf "$TMP/$file" -C /opt/keeper-node --strip-components=1 --no-same-owner
  for c in node npm npx; do [ -e "/usr/bin/$c" ] || ln -s "/opt/keeper-node/bin/$c" "/usr/bin/$c"; done
}
pnpm_prereq() {
  if pnpm_ok; then
    say "pnpm $PNPM_VERSION is already here"
    return
  fi
  ! have pnpm || die "pnpm is here in another version ($(cd / && pnpm --version)), and this needs $PNPM_VERSION"
  have npm || die 'node is here without npm. Install npm, then run this again.'
  say "Installing pnpm $PNPM_VERSION"
  npm install -g --prefix /usr/local --no-fund --no-audit --no-update-notifier "pnpm@$PNPM_VERSION"
}
as_postgres() { (cd / && runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtA "$@"); }
postgres_prereq() {
  if databases_ok; then
    say "Postgres and the databases in $ENV_FILE are already here"
    return
  fi
  [ ! -e "$ENV_FILE" ] || die "$ENV_FILE is here and its databases do not answer. Fix it (or move it away), then run this again."
  if [ "$PM" = apt ]; then
    have psql && id -u postgres >/dev/null 2>&1 || install postgresql
  else
    have postgresql-setup || install postgresql-server
    # Passwords over TCP: the default there, ident, refuses them.
    [ -e /var/lib/pgsql/data/PG_VERSION ] || PGSETUP_INITDB_OPTIONS='--auth-host=scram-sha-256' postgresql-setup --initdb
  fi
  systemctl enable --now postgresql
  local i
  for i in $(seq 30); do
    as_postgres -c 'select 1' >/dev/null 2>&1 && break
    [ "$i" -lt 30 ] || die 'Postgres does not answer: journalctl -u postgresql'
    sleep 1
  done

  [ -z "$(as_postgres -c "select 1 from pg_roles where rolname = 'keeper'")" ] ||
    die "Postgres already has a keeper role, and its password is not known here. Write $ENV_FILE by hand (see README)."
  local db port password
  for db in keeper identity; do
    [ -z "$(as_postgres -c "select 1 from pg_database where datname = '$db'")" ] || die "Postgres already has a database named $db, which may be someone else's. Write $ENV_FILE by hand (see README)."
  done
  port="$(as_postgres -c 'show port')"
  password="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  say 'Making the keeper role and its two databases'
  # On standard input, so the password is never in the process list.
  printf "CREATE ROLE keeper LOGIN PASSWORD '%s';\nCREATE DATABASE keeper OWNER keeper;\nCREATE DATABASE identity OWNER keeper;\n" "$password" | as_postgres
  (
    umask 077
    cat >"$TMP/keeper.env" <<EOF
APP_PASSWORD=keeper
INTERNAL_TICK_KEY=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
TZ=America/Chicago
DATABASE_URL=postgres://keeper:$password@127.0.0.1:$port/keeper
AUTH_DATABASE_URL=postgres://keeper:$password@127.0.0.1:$port/identity
EOF
  )
  command install -m 0600 "$TMP/keeper.env" "$ENV_FILE"
  databases_ok || die "the databases were made, and a password sign-in over 127.0.0.1 is refused. Check pg_hba.conf for a scram-sha-256 line."
}
native_prereqs() {
  node_prereq
  pnpm_prereq
  user_ok || useradd --system --no-create-home --shell "$(command -v nologin || echo /bin/false)" keeper
  postgres_prereq
}

base
"${MODE}_prereqs"
echo
check || die 'something is still missing (above)'
echo
if [ "$MODE" = docker ]; then
  echo 'Next: cp .env.example .env, set APP_PASSWORD and POSTGRES_PASSWORD in it, then: bash scripts/up.sh'
  [ "$GROUP" = 1 ] || echo '(with sudo, unless your user is in the docker group)'
else
  echo "Next: set APP_PASSWORD in $ENV_FILE, put the repo at /opt/automation-testing, run scripts/build.sh there,"
  echo 'then copy infra/systemd/*.service to /etc/systemd/system and: systemctl enable --now keeper-api keeper-scheduler keeper-web'
fi
