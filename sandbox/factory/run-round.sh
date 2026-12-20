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
# The Jev key is read from its store at call time, for that one process only, and never written or
# printed: the macOS Keychain item first, else Vercel (which no longer exports "Secret" values).
if security find-generic-password -s typesafe-api-key >/dev/null 2>&1; then
  KEY_FROM='TYPESAFE_API_KEY="$(security find-generic-password -s typesafe-api-key -w)"'
  export JEV_SCOUT="$KEY_FROM PYTHONPATH='$JEV_SRC' '$PIDEV/.venv/bin/python' -m jev_platform scout"
else
  export JEV_SCOUT="cd '$PIDEV/dashboard' && PYTHONPATH='$JEV_SRC' vercel env run -e production --non-interactive -- '$PIDEV/.venv/bin/python' -m jev_platform scout"
fi
cd "$REPO"
node sandbox/factory/loop.mjs --round="$ROUND" --jobs="$JOBS" --bench="${BENCH:-1000}" --workers="${WORKERS:-6}" --jev=1 --sample="${SAMPLE:-250}" --jev-usd=1 --run="${RUN:-1}"
