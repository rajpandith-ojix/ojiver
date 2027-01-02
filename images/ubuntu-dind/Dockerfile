# Pin Ubuntu 24.04 LTS base image
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

# Install base tools, git, networking/iptables for inner dockerd, OpenSSH server, ttyd, and tini
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    gnupg \
    iproute2 \
    iptables \
    openssh-server \
    sudo \
    tini \
    ttyd \
    uidmap \
    && rm -rf /var/lib/apt/lists/*

# Install Docker Engine from Docker's official Ubuntu Noble repository
RUN install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && . /etc/os-release \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        docker-ce \
        docker-ce-cli \
        containerd.io \
        docker-buildx-plugin \
        docker-compose-plugin \
    && rm -rf /var/lib/apt/lists/*

# Configure OpenSSH server (key-only auth; no baked secrets)
RUN mkdir -p /run/sshd \
    && sed -i 's/#PasswordAuthentication yes/PasswordAuthentication no/' /etc/ssh/sshd_config \
    && sed -i 's/#PubkeyAuthentication yes/PubkeyAuthentication yes/' /etc/ssh/sshd_config \
    && sed -i 's/#PermitRootLogin prohibit-password/PermitRootLogin no/' /etc/ssh/sshd_config

# Create developer user with access to the inner Docker daemon only
RUN useradd -m -s /bin/bash dev \
    && usermod -aG docker dev \
    && mkdir -p /home/dev/.ssh \
    && chmod 700 /home/dev/.ssh \
    && chown -R dev:dev /home/dev/.ssh

VOLUME /var/lib/docker

COPY ttyd-clipboard.html /tmp/ttyd-clipboard.html
RUN mkdir -p /usr/local/share/ojiver-ttyd \
    && ttyd --port 17681 bash >/dev/null 2>&1 & \
    TTYD_PID=$!; \
    sleep 1; \
    curl -fsSL http://127.0.0.1:17681/ -o /usr/local/share/ojiver-ttyd/index.raw.html; \
    kill "$TTYD_PID" || true; \
    awk 'BEGIN { while ((getline line < "/tmp/ttyd-clipboard.html") > 0) snippet = snippet line "\n"; close("/tmp/ttyd-clipboard.html") } { idx = index($0, "</body>"); if (idx > 0) { print substr($0, 1, idx - 1) snippet substr($0, idx) } else { print } }' \
      /usr/local/share/ojiver-ttyd/index.raw.html > /usr/local/share/ojiver-ttyd/index.html \
    && rm -f /usr/local/share/ojiver-ttyd/index.raw.html /tmp/ttyd-clipboard.html \
    && chmod 644 /usr/local/share/ojiver-ttyd/index.html

COPY entrypoint.sh /usr/local/bin/ojiver-entrypoint.sh
COPY healthcheck.sh /usr/local/bin/ojiver-healthcheck.sh
RUN sed -i 's/\r$//' /usr/local/bin/ojiver-entrypoint.sh /usr/local/bin/ojiver-healthcheck.sh \
    && chmod +x /usr/local/bin/ojiver-entrypoint.sh /usr/local/bin/ojiver-healthcheck.sh

EXPOSE 22 7681

HEALTHCHECK --interval=5s --timeout=5s --start-period=15s --retries=6 \
    CMD /usr/local/bin/ojiver-healthcheck.sh

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/ojiver-entrypoint.sh"]
