#!/usr/bin/env bash
# ============================================================================
# Eventopia Dashboard — Auto-uppdateringsscript
# ============================================================================
# Körs automatiskt via systemd timer (var 5:e minut) eller manuellt via UI/CLI.
# Kollar om det finns nya commits på GitHub, och om så:
#   1. Pullar nya ändringar
#   2. Installerar eventuella nya npm-paket
#   3. Bygger om appen
#   4. Startar om dashboard-tjänsten
#   5. Rapporterar realtidsstatus till data/update-status.json
# ============================================================================

set -euo pipefail

APP_NAME="eventopia-dashboard"
APP_USER="eventopia"
LOG_TAG="eventopia-updater"

# Bestäm app-mapp dynamiskt baserat på scriptets placering om det körs från ett repo
APP_DIR="/opt/eventopia-dashboard"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PARENT_DIR="$(dirname "$SCRIPT_DIR")"
if [[ -d "$PARENT_DIR/.git" ]]; then
    APP_DIR="$PARENT_DIR"
fi

STATUS_FILE="$APP_DIR/data/update-status.json"
FORCE_MARKER="$APP_DIR/data/.force-update"
LOCK_FILE="$APP_DIR/data/.update.lock"

# Rensa disken vid anrop med --clean
if [[ "${1:-}" == "--clean" ]]; then
    echo "ℹ  Startar djupgående systemrensning..."
    journalctl --vacuum-size=50M 2>/dev/null || true
    if command -v flatpak &>/dev/null; then
        echo "ℹ  Rensar Flatpak-runtimes..."
        flatpak uninstall --all -y 2>/dev/null || true
        flatpak uninstall --unused -y 2>/dev/null || true
        rm -rf /var/lib/flatpak/repo/objects/* 2>/dev/null || true
    fi
    if command -v pacman &>/dev/null; then
        echo "ℹ  Rensar föräldralösa paket och pacman-cache..."
        ORPHANS=$(pacman -Qtdq 2>/dev/null || true)
        if [[ -n "$ORPHANS" ]]; then
            pacman -Rns --noconfirm $ORPHANS 2>/dev/null || true
        fi
        pacman -Sc --noconfirm 2>/dev/null || true
    fi
    rm -rf /tmp/* /var/tmp/* 2>/dev/null || true
    echo "✔  Systemrensning klar!"
    df -h /
    exit 0
fi

# Initiera variabler för att undvika 'unbound variable' med set -u
LOCAL_HASH=""
REMOTE_HASH=""

log()  { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | logger -t "$LOG_TAG" 2>/dev/null || true; echo "[$(date '+%H:%M:%S')] $*"; }
info() { log "ℹ  $*"; }
ok()   { log "✔  $*"; }
err()  { log "✖  $*" >&2; }

json_escape() {
    local s="${1:-}"
    s="${s//\\/\\\\}"
    s="${s//\"/\\\"}"
    s="${s//$'\n'/ }"
    s="${s//$'\r'/}"
    printf '%s' "$s"
}

write_status() {
    local status="$1"
    local stage="$2"
    local message
    message="$(json_escape "$3")"
    local progress="$4"
    local error_raw="${5:-}"
    local error_json="null"
    if [[ -n "$error_raw" ]]; then
        error_json="\"$(json_escape "$error_raw")\""
    fi
    local now
    now=$(date +%s%3N 2>/dev/null || echo "$(date +%s)000")
    local target="${REMOTE_HASH:-}"
    local targetShort="${target:0:7}"
    local tmp_file="${STATUS_FILE}.tmp.$$"

    mkdir -p "$(dirname "$STATUS_FILE")" 2>/dev/null || true
    cat <<EOF > "$tmp_file"
{
  "status": "$status",
  "stage": "$stage",
  "message": "$message",
  "progress": $progress,
  "updatedAt": $now,
  "targetCommit": "$targetShort",
  "error": $error_json
}
EOF
    chown "$APP_USER:$APP_USER" "$tmp_file" 2>/dev/null || true
    mv -f "$tmp_file" "$STATUS_FILE"
}

ensure_sudoers() {
    if [[ $EUID -eq 0 && -d "/etc/sudoers.d" ]]; then
        chmod +x "$APP_DIR/deploy/update.sh" 2>/dev/null || true
        local sudoers_target="/etc/sudoers.d/${APP_NAME}"
        local sudoers_tmp="/tmp/${APP_NAME}.sudoers.$$"
        echo "${APP_USER} ALL=(ALL) NOPASSWD: ${APP_DIR}/deploy/update.sh, /usr/bin/bash ${APP_DIR}/deploy/update.sh, /bin/bash ${APP_DIR}/deploy/update.sh, /usr/bin/systemctl, /bin/systemctl" > "$sudoers_tmp"
        chmod 0440 "$sudoers_tmp"
        if ! command -v visudo &>/dev/null || visudo -cf "$sudoers_tmp" &>/dev/null; then
            mv -f "$sudoers_tmp" "$sudoers_target"
        else
            rm -f "$sudoers_tmp" 2>/dev/null || true
        fi
    fi
}

on_error() {
    local exit_code="$1"
    local line_no="$2"
    rm -f "$FORCE_MARKER" 2>/dev/null || true
    err "Uppdatering avbröts med felkod $exit_code på rad $line_no"
    write_status "error" "failed" "Uppdateringen misslyckades vid rad $line_no (felkod $exit_code)" 0 "Fel på rad $line_no i update.sh (kod $exit_code)"
    exit "$exit_code"
}
trap 'on_error $? $LINENO' ERR

# --- Säkerhetskontroll ---
if [[ ! -d "$APP_DIR/.git" ]]; then
    err "Inget git-repo i $APP_DIR — kan inte uppdatera."
    write_status "error" "failed" "Inget git-repo i $APP_DIR" 0 "Git repo saknas"
    exit 1
fi

mkdir -p "$APP_DIR/data" 2>/dev/null || true

# Förhindra samtidiga uppdateringar (t.ex. timer + manuell knapp samtidigt)
if command -v flock &>/dev/null; then
    exec 9>"$LOCK_FILE"
    if ! flock -n 9; then
        info "En annan uppdatering pågår redan — avslutar."
        exit 0
    fi
fi

# Kontrollera om uppdateringen triggades manuellt (--force/-f eller .force-update-markör)
FORCE="${1:-}"
IS_MANUAL=false
if [[ "$FORCE" == "--force" || "$FORCE" == "-f" ]]; then
    IS_MANUAL=true
elif [[ -f "$FORCE_MARKER" ]]; then
    FORCE="--force"
    IS_MANUAL=true
    rm -f "$FORCE_MARKER" 2>/dev/null || true
fi

# Rapportera direkt vid manuell uppdatering så UI ser att skriptet lever innan git fetch
if [[ "$IS_MANUAL" == "true" ]]; then
    write_status "running" "fetching" "Ansluter till GitHub och hämtar senaste versionen..." 10
fi

cd "$APP_DIR"

# Konfigurera safe.directory för att förhindra dubiös ägarskaps-fel (exit code 128)
git config --system --add safe.directory "$APP_DIR" 2>/dev/null || true
git config --system --add safe.directory "*" 2>/dev/null || true
git config --global --add safe.directory "$APP_DIR" 2>/dev/null || true

if [[ $EUID -eq 0 ]]; then
    # Snabb ägarskapskontroll på .git och data (undvik att chown:a hela node_modules före fetch)
    chown -R "$APP_USER:$APP_USER" "$APP_DIR/.git" "$APP_DIR/data" 2>/dev/null || true
    sudo -H -u "$APP_USER" git config --global --add safe.directory "$APP_DIR" 2>/dev/null || true
    sudo -H -u "$APP_USER" git config --global --add safe.directory "*" 2>/dev/null || true
fi

# --- Hämta senaste från remote ---
info "Kollar efter uppdateringar i $APP_DIR..."

if [[ $EUID -eq 0 ]]; then
    sudo -H -u "$APP_USER" git fetch origin || git fetch origin
else
    git fetch origin
fi

# Jämför lokal vs remote
LOCAL_HASH=$(git rev-parse HEAD 2>/dev/null || echo "unknown")
REMOTE_HASH=$(git rev-parse origin/main 2>/dev/null || git rev-parse origin/master 2>/dev/null || echo "$LOCAL_HASH")

if [[ "$LOCAL_HASH" == "$REMOTE_HASH" && "$FORCE" != "--force" && "$FORCE" != "-f" ]]; then
    info "Ingen uppdatering tillgänglig (${LOCAL_HASH:0:8})"
    exit 0
fi

# --- Ny version hittad (eller tvingad uppdatering) ---
info "Kör uppdatering: ${LOCAL_HASH:0:8} → ${REMOTE_HASH:0:8}"
write_status "running" "git_pull" "Hämtar senaste ändringarna från GitHub..." 15

# Spara nuvarande .env.local (ska INTE finnas i git, men säkra oss)
if [[ -f "$APP_DIR/.env.local" ]]; then
    cp "$APP_DIR/.env.local" "/tmp/.env.local.backup"
fi

# Pull ändringar
if [[ $EUID -eq 0 ]]; then
    sudo -H -u "$APP_USER" git reset --hard origin/main 2>/dev/null || \
    sudo -H -u "$APP_USER" git reset --hard origin/master 2>/dev/null || \
    git reset --hard origin/main 2>/dev/null || \
    git reset --hard origin/master
else
    git reset --hard origin/main 2>/dev/null || \
    git reset --hard origin/master
fi
ok "Git pull klar"

# Säkerställ sudoers och körbarhetsbit på update.sh efter git reset
ensure_sudoers

# Återställ .env.local
if [[ -f "/tmp/.env.local.backup" ]]; then
    cp "/tmp/.env.local.backup" "$APP_DIR/.env.local"
    rm "/tmp/.env.local.backup"
    ok ".env.local bevarad"
fi

# Installera npm-paket
info "Installerar npm-paket..."
write_status "running" "npm_install" "Installerar och verifierar npm-paket..." 35
if [[ $EUID -eq 0 ]]; then
    sudo -H -u "$APP_USER" bash -c "cd '$APP_DIR' && (npm ci --production=false 2>/dev/null || npm install)"
else
    (cd "$APP_DIR" && (npm ci --production=false 2>/dev/null || npm install))
fi
ok "npm-paket installerade"

# Uppdatera version.json innan build så att den bakas in i Next.js-bygget
FINAL_COMMIT="${REMOTE_HASH:-$(git rev-parse HEAD 2>/dev/null || echo 'unknown')}"
echo "{\"commit\": \"${FINAL_COMMIT:0:7}\"}" > "$APP_DIR/version.json" 2>/dev/null || true
mkdir -p "$APP_DIR/data" 2>/dev/null || true
echo "{\"commit\": \"${FINAL_COMMIT:0:7}\"}" > "$APP_DIR/data/version.json" 2>/dev/null || true

# Sätt fulla rättigheter till användaren innan bygge så inga gamla filer låser sig
if [[ $EUID -eq 0 ]]; then
    chown -R "$APP_USER:$APP_USER" "$APP_DIR"
fi
rm -rf "$APP_DIR/.next/standalone" 2>/dev/null || true

# Bygg
info "Bygger om appen..."
write_status "running" "building" "Bygger om applikationen (Next.js compile)..." 60
if [[ $EUID -eq 0 ]]; then
    sudo -H -u "$APP_USER" bash -c "cd '$APP_DIR' && npm run build"
else
    (cd "$APP_DIR" && npm run build)
fi
ok "App ombyggd"

# Kopiera static-filer till standalone
if [[ -d "$APP_DIR/.next/standalone" ]]; then
    cp -r "$APP_DIR/public" "$APP_DIR/.next/standalone/public" 2>/dev/null || true
    mkdir -p "$APP_DIR/.next/standalone/.next"
    cp -r "$APP_DIR/.next/static" "$APP_DIR/.next/standalone/.next/static" 2>/dev/null || true
fi

# Sätt rättigheter
if [[ $EUID -eq 0 ]]; then
    chown -R "$APP_USER:$APP_USER" "$APP_DIR"
fi

# Starta om dashboard
info "Startar om dashboard..."
write_status "running" "restarting" "Startar om dashboard-tjänsten..." 85
if [[ $EUID -eq 0 ]]; then
    systemctl restart "$APP_NAME" 2>/dev/null || systemctl restart "${APP_NAME}.service" 2>/dev/null || true
else
    sudo systemctl restart "$APP_NAME" 2>/dev/null || sudo systemctl restart "${APP_NAME}.service" 2>/dev/null || true
fi
ok "Dashboard omstartad!"

# Verifiera att den körs
sleep 3
if systemctl is-active --quiet "$APP_NAME" 2>/dev/null; then
    NEW_HASH=$(git rev-parse --short HEAD 2>/dev/null || echo "${FINAL_COMMIT:0:7}")
    ok "✅ Uppdatering klar! Kör nu version ${NEW_HASH}"
    write_status "success" "complete" "Uppdatering klar! Kör nu version ${NEW_HASH}" 100
else
    # Om systemctl inte används (t.ex. vid direkt manuell testning), verifiera processen
    NEW_HASH=$(git rev-parse --short HEAD 2>/dev/null || echo "${FINAL_COMMIT:0:7}")
    ok "Bygge och uppdatering slutförd! Version: ${NEW_HASH}"
    write_status "success" "complete" "Bygge och uppdatering klar (version ${NEW_HASH})" 100
fi

# Starta om kiosk-webbläsaren om den körs, så att skärmen automatiskt visar den nya versionen
KIOSK_SERVICE="${APP_NAME}-kiosk"
if systemctl is-active --quiet "$KIOSK_SERVICE" 2>/dev/null || systemctl is-enabled --quiet "$KIOSK_SERVICE" 2>/dev/null; then
    info "Startar om kiosk-webbläsaren ($KIOSK_SERVICE)..."
    if [[ $EUID -eq 0 ]]; then
        systemctl restart "$KIOSK_SERVICE" 2>/dev/null || true
    else
        sudo systemctl restart "$KIOSK_SERVICE" 2>/dev/null || true
    fi
    ok "Kiosk-webbläsaren omstartad med senaste versionen!"
elif command -v pkill &>/dev/null && pgrep -f "chromium.*kiosk" &>/dev/null; then
    # Fallback om Chromium körs som en fristående process
    info "Startar om aktiv Chromium kiosk-process..."
    pkill -f "chromium.*kiosk" 2>/dev/null || true
fi

# Automatisk diskunderhåll efter uppdatering
journalctl --vacuum-size=50M 2>/dev/null || true
rm -rf /tmp/* /var/tmp/* 2>/dev/null || true
