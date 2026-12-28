#!/usr/bin/env bash
# Run the project checks locally. Usage: scripts/ci.sh [changed|fast|all|full] [--force] [--only CHECK] [--list]
# See scripts/ci.py.
exec python3 "$(dirname "${BASH_SOURCE[0]}")/ci.py" "$@"
