#!/bin/sh
# Runs a git hook step in the checkout's lane when the `lane` CLI is there, and as is anywhere else.
set -e
command -v lane >/dev/null 2>&1 && [ -f .lane/lane.json ] && exec lane exec -- "$@"
exec "$@"
