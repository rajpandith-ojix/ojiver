#!/usr/bin/env bash
set -euo pipefail

# Clean up stale PID/socket files on container restart
rm -f /var/run/docker.pid /var/run/docker/containerd/containerd.pid

# Inject runtime SSH public key if provided (never bake keys into the image)
if [ -n "${OJIVER_SSH_PUBLIC_KEY:-}" ]; then
    mkdir -p /home/dev/.ssh
    printf '%s\n' "${OJIVER_SSH_PUBLIC_KEY}" > /home/dev/.ssh/authorized_keys
    chmod 700 /home/dev/.ssh
    chmod 600 /home/dev/.ssh/authorized_keys
    chown -R dev:dev /home/dev/.ssh
fi

# Start OpenSSH daemon in the background
/usr/sbin/sshd

# Start ttyd web terminal on port 7681 as dev user (for HTTP/Quick Tunnel access)
if command -v ttyd >/dev/null 2>&1; then
    TTYD_INDEX_ARG=""
    if [ -f /usr/local/share/ojiver-ttyd/index.html ]; then
        TTYD_INDEX_ARG="-I /usr/local/share/ojiver-ttyd/index.html"
    fi
    if [ -n "${OJIVER_TERMINAL_AUTH:-}" ]; then
        runuser -u dev -- ttyd --writable --port 7681 ${TTYD_INDEX_ARG} -c "${OJIVER_TERMINAL_AUTH}" bash -l >/var/log/ttyd.log 2>&1 &
    else
        runuser -u dev -- ttyd --writable --port 7681 ${TTYD_INDEX_ARG} bash -l >/var/log/ttyd.log 2>&1 &
    fi
fi

# Start inner Docker daemon on local Unix socket only (never expose TCP API)
exec dockerd \
    --host=unix:///var/run/docker.sock \
    --storage-driver=overlay2
