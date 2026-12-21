FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/home/webos \
    SHELL=/bin/bash \
    TERM=xterm-256color \
    COLORTERM=truecolor \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    WEBOS_HOME=/home/webos \
    NPM_CONFIG_PREFIX=/home/webos/.local \
    PIP_BREAK_SYSTEM_PACKAGES=1 \
    PATH="/home/webos/.local/bin:/usr/local/bin:/usr/bin:/bin"

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    bash-completion \
    coreutils \
    findutils \
    grep \
    sed \
    gawk \
    procps \
    less \
    file \
    tree \
    tar \
    zip \
    unzip \
    gzip \
    curl \
    wget \
    jq \
    ca-certificates \
    git \
    python3 \
    python3-pip \
    python3-venv \
    nodejs \
    npm \
    make \
    gcc \
    g++ \
    nano \
    vim \
    tmux \
    htop \
    locales \
    && rm -rf /var/lib/apt/lists/*

# Create non-root webos user with uid/gid 1000
RUN if id -u ubuntu >/dev/null 2>&1; then userdel -r ubuntu || true; fi \
    && groupadd -g 1000 webos \
    && useradd -m -u 1000 -g 1000 -d /home/webos -s /bin/bash webos \
    && mkdir -p \
       /home/webos/Apps \
       /home/webos/Desktop \
       /home/webos/Documents \
       /home/webos/Downloads \
       /home/webos/Pictures \
       /home/webos/Music \
       /home/webos/Videos \
       /home/webos/.config \
       /home/webos/.local/bin \
       /home/webos/.local/share/webos/examples \
       /home/webos/.cache \
    && chown -R webos:webos /home/webos

COPY bashrc /etc/skel/.bashrc
COPY bashrc /home/webos/.bashrc
COPY profile /etc/skel/.profile
COPY profile /home/webos/.profile
COPY entrypoint.sh /usr/local/bin/webos-entrypoint.sh
COPY scripts/install-agy.sh /usr/local/bin/install-agy.sh

# WebOS & Autolang CLI binaries built by multi-stage or copied during image build
# They are placed at /usr/local/bin/webos and /usr/local/bin/atl
COPY webos /usr/local/bin/webos
COPY atl /usr/local/bin/atl

RUN chmod 755 /usr/local/bin/webos-entrypoint.sh /usr/local/bin/install-agy.sh /usr/local/bin/webos /usr/local/bin/atl \
    && chown webos:webos /home/webos/.bashrc /home/webos/.profile \
    && /usr/local/bin/webos completion bash > /etc/bash_completion.d/webos 2>/dev/null || true

USER webos
WORKDIR /home/webos

ENTRYPOINT ["/usr/local/bin/webos-entrypoint.sh"]
CMD ["/bin/bash", "-l"]
