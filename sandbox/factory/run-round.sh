#!/usr/bin/env bash
# One overnight round on Phill's Mac mini: 10,000 jobs + 1,000 benchmark, Jev ranks a 250-job sample.
# Usage: sandbox/factory/run-round.sh <round> [jobs]
set -euo pipefail
ROUND="$1"; JOBS="${2:-10000}"
REPO="$(git rev-parse --show-toplevel)"
PIDEV="${PIDEV:-$HOME/Pi-Dev-Ops}"
# PIDEV holds the Vercel link and the Python environment. JEV_SRC is the checkout whose jev_platform
# runs: use a current copy of origin/main, because older ones have no US$20 daily cap (spend.py).
JEV_SRC="${JEV_SRC:-$PIDEV}"
[ -f "$JEV_SRC/jev_platform/spend.py" ] || { echo "JEV_SRC=$JEV_SRC has no jev_platform/spend.py (daily cap); point it at a current Pi-Dev-Ops" >&2; exit 2; }
# Jev key is injected by Vercel at call time and never written anywhere (Pi-Dev-Ops jev skill).
export JEV_SCOUT="cd '$PIDEV/dashboard' && PYTHONPATH='$JEV_SRC' vercel env run -e production --non-interactive -- '$PIDEV/.venv/bin/python' -m jev_platform scout"
cd "$REPO"
node sandbox/factory/loop.mjs --round="$ROUND" --jobs="$JOBS" --bench="${BENCH:-1000}" --workers="${WORKERS:-6}" --jev=1 --sample="${SAMPLE:-250}" --jev-usd=1
