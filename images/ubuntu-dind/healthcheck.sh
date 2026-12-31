#!/usr/bin/env bash
set -euo pipefail

# Verify inner Docker daemon responds and sshd is running
docker info >/dev/null 2>&1
pgrep -x sshd >/dev/null 2>&1
