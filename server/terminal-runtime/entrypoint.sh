#!/usr/bin/env bash
set -euo pipefail

HOME_DIR="${WEBOS_HOME:-/home/webos}"

# Ensure standard WebOS directories exist inside persistent home
mkdir -p \
  "${HOME_DIR}/Apps" \
  "${HOME_DIR}/Desktop" \
  "${HOME_DIR}/Documents" \
  "${HOME_DIR}/Downloads" \
  "${HOME_DIR}/Pictures" \
  "${HOME_DIR}/Music" \
  "${HOME_DIR}/Videos" \
  "${HOME_DIR}/.config" \
  "${HOME_DIR}/.local/bin" \
  "${HOME_DIR}/.local/share/webos/examples" \
  "${HOME_DIR}/.cache"

if [[ ! -f "${HOME_DIR}/.bashrc" && -f /etc/skel/.bashrc ]]; then
  cp /etc/skel/.bashrc "${HOME_DIR}/.bashrc"
fi

if [[ ! -f "${HOME_DIR}/.profile" && -f /etc/skel/.profile ]]; then
  cp /etc/skel/.profile "${HOME_DIR}/.profile"
fi

# Configure user-local npm prefix without touching host/root
export NPM_CONFIG_PREFIX="${HOME_DIR}/.local"
export PATH="${HOME_DIR}/.local/bin:${PATH}"

exec "$@"
