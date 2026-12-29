#!/usr/bin/env bash
set -euo pipefail

# Helper privilegiato da installare in /usr/local/bin/vps-panel-helper
# e autorizzare in /etc/sudoers.d/vps-panel per l'utente che esegue il backend.
#
# Esempio /etc/sudoers.d/vps-panel:
# antigravity ALL=(root) NOPASSWD: /usr/local/bin/vps-panel-helper *

ACTION="${1:-}"
SLUG="${2:-}"

if [[ ! "$SLUG" =~ ^[a-z0-9-]+$ ]]; then
  echo "Slug non valido" >&2
  exit 1
fi

SITES_AVAILABLE="/etc/nginx/sites-available"
SITES_ENABLED="/etc/nginx/sites-enabled"
TARGET="$SITES_AVAILABLE/hub-${SLUG}.conf"
LINK="$SITES_ENABLED/hub-${SLUG}.conf"

case "$ACTION" in
  write-nginx)
    TMP_FILE="$(mktemp)"
    cat > "$TMP_FILE"
    mv "$TMP_FILE" "$TARGET"
    chmod 644 "$TARGET"
    ln -sf "$TARGET" "$LINK"
    nginx -t
    systemctl reload nginx
    ;;
  remove-nginx)
    rm -f "$LINK" "$TARGET"
    nginx -t
    systemctl reload nginx
    ;;
  *)
    echo "Azione non supportata: $ACTION" >&2
    exit 1
    ;;
esac
