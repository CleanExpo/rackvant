#!/usr/bin/env bash
# One overnight round on Phill's Mac mini: 10,000 jobs + 1,000 benchmark, Jev ranks a 250-job sample.
# Usage: sandbox/factory/run-round.sh <round> [jobs]
set -euo pipefail
ROUND="$1"; JOBS="${2:-10000}"
REPO="$(git rev-parse --show-toplevel)"
PIDEV="${PIDEV:-$HOME/Pi-Dev-Ops}"
# Jev key is injected by Vercel at call time and never written anywhere (Pi-Dev-Ops jev skill).
export JEV_SCOUT="cd $PIDEV/dashboard && PYTHONPATH=$PIDEV vercel env run -e production --non-interactive -- $PIDEV/.venv/bin/python -m jev_platform scout"
cd "$REPO"
node sandbox/factory/loop.mjs --round="$ROUND" --jobs="$JOBS" --bench=1000 --workers="${WORKERS:-6}" --jev=1 --jev-usd=1
