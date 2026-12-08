# Pi dev container: pinned Pi, no host credentials inside.
FROM node:22-slim
ARG PI_VERSION=1.8.0
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates ripgrep fd-find \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@${PI_VERSION}
RUN ln -s $(which fdfind) /usr/local/bin/fd
# non-root user (node user already exists in the image)
USER node
WORKDIR /work
ENV HOME=/home/node
RUN mkdir -p /home/node/.pi/agent/extensions
