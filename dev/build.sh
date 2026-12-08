#!/usr/bin/env bash
# Build the pinned Pi dev image.
set -euo pipefail
cd "$(dirname "$0")"
docker build --build-arg PI_VERSION=1.8.0 -t routed-harness-pi:1.8.0 .
