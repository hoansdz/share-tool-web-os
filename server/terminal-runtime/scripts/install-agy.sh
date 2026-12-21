#!/usr/bin/env bash
set -euo pipefail

# Helper script to install official AI coding agent CLIs into user-local space.
# Does not bundle credentials or share accounts across users.
TARGET="${1:-agy}"
ACTION="${2:-install}"

mkdir -p "${HOME}/.local/bin"

case "${TARGET}" in
  agy)
    if [[ "${ACTION}" != "update" ]] && command -v agy >/dev/null 2>&1; then
      agy --version || true
      exit 0
    fi
    echo "Installing official Google Antigravity CLI (agy) into ~/.local/bin..."
    curl -fsSL https://antigravity.google/cli/install.sh | bash
    if command -v agy >/dev/null 2>&1; then
      agy --version || true
    elif [[ -x "${HOME}/.local/bin/agy" ]]; then
      "${HOME}/.local/bin/agy" --version || true
    else
      echo "Installer completed. Open a new terminal or ensure ~/.local/bin is in PATH."
    fi
    echo "Run 'agy' inside your project directory to authenticate via your browser."
    ;;
  codex)
    npm install -g @openai/codex
    ;;
  claude)
    npm install -g @anthropic-ai/claude-code
    ;;
  gemini)
    npm install -g @google/gemini-cli
    ;;
  *)
    echo "Usage: install-agy.sh [agy|codex|claude|gemini] [install|update]" >&2
    exit 2
    ;;
esac
