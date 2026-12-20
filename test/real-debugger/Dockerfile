ARG UBUNTU=24.04
FROM ubuntu:${UBUNTU}

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils git \
      g++ gdb lldb \
      xvfb xauth \
      libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libcups2t64 libdrm2 libgbm1 libgtk-3-0t64 \
      libnss3 libsecret-1-0 libxcomposite1 libxdamage1 libxkbfile1 libxrandr2 libxss1 \
 && rm -rf /var/lib/apt/lists/*

ARG NODE_VERSION=22.24.0
ARG NODE_SHA256_ARM64=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
ARG NODE_SHA256_X64=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
RUN arch="$(dpkg --print-architecture)" \
 && case "$arch" in arm64) node=arm64 sum="$NODE_SHA256_ARM64" ;; amd64) node=x64 sum="$NODE_SHA256_X64" ;; *) exit 1 ;; esac \
 && curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node}.tar.xz" \
 && echo "$sum  /tmp/node.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE \
 && rm /tmp/node.tar.xz

USER ubuntu
WORKDIR /home/ubuntu
