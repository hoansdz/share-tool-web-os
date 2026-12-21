#!/usr/bin/env bash
set -euo pipefail

# Helper script to install official AI coding agent CLIs into user-local space.
# Does not bundle credentials or share accounts across users.
TARGET="${1:-agy}"

case "${TARGET}" in
  agy)
    echo "Checking official AGY CLI availability..."
    if command -v agy >/dev/null 2>&1; then
      agy --version
      exit 0
    fi
    echo "AGY is not pre-installed in this image."
    echo "Install from the official Antigravity CLI distribution into ~/.local/bin,"
    echo "then run 'agy login' inside your personal terminal session."
    exit 1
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
    echo "Usage: install-agy.sh [agy|codex|claude|gemini]" >&2
    exit 2
    ;;
esac
