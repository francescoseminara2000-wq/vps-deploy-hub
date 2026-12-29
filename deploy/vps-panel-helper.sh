#!/usr/bin/env bash
set -euo pipefail

# Helper privilegiato da installare in /usr/local/bin/vps-panel-helper
# e autorizzare in /etc/sudoers.d/vps-panel per l'utente che esegue il backend.
#
# Esempio /etc/sudoers.d/vps-panel:
# antigravity ALL=(root) NOPASSWD: /usr/local/bin/vps-panel-helper *

ACTION="${1:-}"
ARG2="${2:-}"
ARG3="${3:-}"

SITES_AVAILABLE="/etc/nginx/sites-available"
SITES_ENABLED="/etc/nginx/sites-enabled"

case "$ACTION" in
  write-nginx)
    if [[ ! "$ARG2" =~ ^[a-z0-9-]+$ ]]; then
      echo "Slug non valido" >&2
      exit 1
    fi
    TARGET="$SITES_AVAILABLE/hub-${ARG2}.conf"
    LINK="$SITES_ENABLED/hub-${ARG2}.conf"
    TMP_FILE="$(mktemp)"
    cat > "$TMP_FILE"
    mv "$TMP_FILE" "$TARGET"
    chmod 644 "$TARGET"
    ln -sf "$TARGET" "$LINK"
    nginx -t
    systemctl reload nginx
    ;;
  remove-nginx)
    if [[ ! "$ARG2" =~ ^[a-z0-9-]+$ ]]; then
      echo "Slug non valido" >&2
      exit 1
    fi
    rm -f "$SITES_ENABLED/hub-${ARG2}.conf" "$SITES_AVAILABLE/hub-${ARG2}.conf"
    nginx -t
    systemctl reload nginx
    ;;
  create-sftp)
    USERNAME="$ARG2"
    HOMEDIR="$ARG3"
    if [[ ! "$USERNAME" =~ ^hub_[a-z0-9_]{1,24}$ ]]; then
      echo "Username SFTP non valido" >&2
      exit 1
    fi
    if [[ ! "$HOMEDIR" =~ ^/var/www/ ]]; then
      echo "Home SFTP consentita solo sotto /var/www/" >&2
      exit 1
    fi

    read -r PASSWORD
    groupadd -f sftp-hub

    if ! id "$USERNAME" &>/dev/null; then
      useradd -m -d "$HOMEDIR" -s /usr/sbin/nologin -G sftp-hub "$USERNAME"
    else
      usermod -d "$HOMEDIR" -s /usr/sbin/nologin -aG sftp-hub "$USERNAME"
    fi

    echo "${USERNAME}:${PASSWORD}" | chpasswd
    mkdir -p "$HOMEDIR"
    chown -R "${USERNAME}:sftp-hub" "$HOMEDIR"

    SSHD_CONF="/etc/ssh/sshd_config.d/vps-deploy-hub.conf"
    if [[ ! -f "$SSHD_CONF" ]]; then
      mkdir -p /etc/ssh/sshd_config.d
      cat <<'SSHD' > "$SSHD_CONF"
Match Group sftp-hub
    ForceCommand internal-sftp
    PasswordAuthentication yes
    AllowTcpForwarding no
    X11Forwarding no
SSHD
      systemctl reload ssh || systemctl reload sshd || true
    fi
    ;;
  delete-sftp)
    USERNAME="$ARG2"
    if [[ ! "$USERNAME" =~ ^hub_[a-z0-9_]{1,24}$ ]]; then
      echo "Username SFTP non valido" >&2
      exit 1
    fi
    if id "$USERNAME" &>/dev/null; then
      userdel "$USERNAME" || true
    fi
    ;;
  *)
    echo "Azione non supportata: $ACTION" >&2
    exit 1
    ;;
esac
