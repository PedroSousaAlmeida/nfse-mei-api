#!/usr/bin/env bash
# Keycloak local SEM Docker (dev). Baixa a versão fixada, confere o checksum,
# importa o realm de dev (keycloak/matheo-dev-realm.json) e sobe em modo
# start-dev (banco H2 embutido, sem Postgres) com o heap limitado.
#
#   bun run keycloak:start   # sobe em segundo plano e espera ficar pronto
#   bun run keycloak:stop    # derruba
#   bun run keycloak:status
#   bun run keycloak:reset   # apaga o banco do Keycloak: o realm é reimportado no próximo start
#
# Quem tem Docker pode usar o serviço `keycloak` do docker-compose.yml.
# Precisa de Java 21+ (no macOS: brew install openjdk@21).
set -euo pipefail

KC_VERSION="26.8.2"
KC_PORT="${KEYCLOAK_PORT:-8080}"
KC_HEAP="${KEYCLOAK_HEAP:--Xms64m -Xmx384m}"
BASE_DIR="${KEYCLOAK_BASE_DIR:-$HOME/.local/share/matheo-keycloak}"
KC_HOME="$BASE_DIR/keycloak-$KC_VERSION"
PID_FILE="$BASE_DIR/keycloak.pid"
LOG_FILE="$BASE_DIR/keycloak.log"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REALM_FILE="$REPO_DIR/keycloak/matheo-dev-realm.json"
READY_URL="http://localhost:$KC_PORT/realms/matheo-dev/.well-known/openid-configuration"

running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

ensure_java() {
  if [ -z "${JAVA_HOME:-}" ]; then
    # Homebrew no Apple Silicon e no Intel
    for candidate in /opt/homebrew/opt/openjdk@21 /usr/local/opt/openjdk@21; do
      if [ -d "$candidate" ]; then
        export JAVA_HOME="$candidate"
        break
      fi
    done
  fi
  local java="${JAVA_HOME:+$JAVA_HOME/bin/}java"
  local major
  major="$("$java" -version 2>&1 | awk -F'"' '/version/ {split($2, v, "."); print v[1]; exit}' || true)"
  if ! [[ "$major" =~ ^[0-9]+$ ]] || [ "$major" -lt 21 ]; then
    echo "Keycloak $KC_VERSION precisa de Java 21+ (encontrado: ${major:-nenhum}). No macOS: brew install openjdk@21" >&2
    exit 1
  fi
}

sha1_check() {
  # sha1sum no Linux, shasum no macOS
  if command -v sha1sum >/dev/null 2>&1; then
    sha1sum -c - >/dev/null
  else
    shasum -a 1 -c - >/dev/null
  fi
}

port_in_use() {
  curl -s -o /dev/null --max-time 2 "http://localhost:$KC_PORT/" 2>/dev/null
}

install() {
  [ -x "$KC_HOME/bin/kc.sh" ] && return
  mkdir -p "$BASE_DIR"
  local tarball="keycloak-$KC_VERSION.tar.gz"
  local url="https://github.com/keycloak/keycloak/releases/download/$KC_VERSION/$tarball"
  echo "Baixando Keycloak $KC_VERSION..."
  curl -sSfL -o "$BASE_DIR/$tarball" "$url"
  local expected
  expected="$(curl -sSfL "$url.sha1" | awk '{print $1}')"
  if ! echo "$expected  $BASE_DIR/$tarball" | sha1_check; then
    rm -f "$BASE_DIR/$tarball"
    echo "Checksum do Keycloak não confere; download descartado" >&2
    exit 1
  fi
  tar -xzf "$BASE_DIR/$tarball" -C "$BASE_DIR"
  rm "$BASE_DIR/$tarball"
}

start() {
  if running; then
    echo "Keycloak já está rodando (pid $(cat "$PID_FILE")) em http://localhost:$KC_PORT"
    return
  fi
  if port_in_use; then
    echo "A porta $KC_PORT já está em uso (outro Keycloak, ou o serviço do docker-compose?). Pare-o ou use KEYCLOAK_PORT." >&2
    exit 1
  fi
  ensure_java
  install
  mkdir -p "$KC_HOME/data/import"
  cp "$REALM_FILE" "$KC_HOME/data/import/"
  echo "Subindo Keycloak em http://localhost:$KC_PORT (log: $LOG_FILE)..."
  JAVA_OPTS_KC_HEAP="$KC_HEAP" \
    KC_BOOTSTRAP_ADMIN_USERNAME="${KEYCLOAK_ADMIN_USER:-admin}" \
    KC_BOOTSTRAP_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin}" \
    nohup "$KC_HOME/bin/kc.sh" start-dev --http-port "$KC_PORT" --import-realm >"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  for _ in $(seq 1 90); do
    if curl -sf "$READY_URL" >/dev/null 2>&1; then
      echo "Pronto: realm matheo-dev em http://localhost:$KC_PORT/realms/matheo-dev (admin em http://localhost:$KC_PORT/admin)"
      return
    fi
    if ! running; then
      echo "Keycloak saiu durante a subida. Últimas linhas do log:" >&2
      tail -20 "$LOG_FILE" >&2
      rm -f "$PID_FILE"
      exit 1
    fi
    sleep 2
  done
  echo "Keycloak não ficou pronto em 180s. Veja $LOG_FILE" >&2
  exit 1
}

stop() {
  if ! running; then
    echo "Keycloak não está rodando"
    rm -f "$PID_FILE"
    return
  fi
  local pid pids
  pid="$(cat "$PID_FILE")"
  # kc.sh executa o java como filho: espera o wrapper E o java saírem.
  pids="$pid $(pgrep -P "$pid" 2>/dev/null | tr '\n' ' ')"
  # shellcheck disable=SC2086
  kill -TERM $pids 2>/dev/null || true
  for _ in $(seq 1 30); do
    alive=false
    for p in $pids; do kill -0 "$p" 2>/dev/null && alive=true; done
    $alive || break
    sleep 1
  done
  if $alive; then
    echo "Keycloak não saiu em 30s; forçando (SIGKILL)" >&2
    # shellcheck disable=SC2086
    kill -KILL $pids 2>/dev/null || true
    sleep 1
  fi
  for p in $pids; do
    if kill -0 "$p" 2>/dev/null; then
      echo "Não consegui parar o processo $p; o pid continua em $PID_FILE" >&2
      exit 1
    fi
  done
  rm -f "$PID_FILE"
  echo "Keycloak parado"
}

status() {
  if running; then
    echo "rodando (pid $(cat "$PID_FILE")) em http://localhost:$KC_PORT"
  else
    echo "parado"
  fi
}

reset() {
  if running; then
    echo "Pare o Keycloak antes (bun run keycloak:stop)" >&2
    exit 1
  fi
  rm -rf "$KC_HOME/data/h2"
  echo "Banco do Keycloak apagado: o realm será reimportado no próximo start"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  reset) reset ;;
  *)
    echo "uso: $0 {start|stop|status|reset}" >&2
    exit 2
    ;;
esac
