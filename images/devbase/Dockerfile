# syntax=docker/dockerfile:1

# Base dev container image. Projects build FROM this, adding their own system
# packages and dependency layer; see templates/devcontainer/Dockerfile.

ARG UBUNTU_VERSION=24.04
ARG UV_VERSION=0.9.7
ARG NODE_VERSION=26.15.0

FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

# Debian-based (older glibc than Ubuntu 24.04), so its binary runs here; it
# needs libatomic1, installed below.
FROM node:${NODE_VERSION}-bookworm-slim AS node

# Forgejo CLI. Releases ship no checksum manifest, so the hashes are the ones
# verified when this version was pinned.
FROM ubuntu:${UBUNTU_VERSION} AS fj
ARG TARGETARCH
ARG FORGEJO_CLI_VERSION=0.6.0
ARG FORGEJO_CLI_SHA256_AMD64=ea559da5449b6dd7e0dd9f7ea51c906b575696f782edd606b52adcf773602742
ARG FORGEJO_CLI_SHA256_ARM64=f427e0f94e2bf6f4b44bff17020706915bccfe7abb7ad9b9cbb74cc1aa2dd7b5
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN case "$TARGETARCH" in \
         amd64) arch=x86_64;  sha256="$FORGEJO_CLI_SHA256_AMD64" ;; \
         arm64) arch=aarch64; sha256="$FORGEJO_CLI_SHA256_ARM64" ;; \
         *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
       esac \
    && curl -fsSL -o /tmp/fj.tar.gz \
       "https://codeberg.org/forgejo-contrib/forgejo-cli/releases/download/v${FORGEJO_CLI_VERSION}/forgejo-cli-${arch}-linux.tar.gz" \
    && echo "${sha256}  /tmp/fj.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/fj.tar.gz -C /usr/local/bin fj

# Default agent skills, from the published agent-skills repo. ADD of a git
# ref resolves it to a commit on every build, so a new commit busts the cache.
FROM ubuntu:${UBUNTU_VERSION} AS skills
ARG AGENT_SKILLS_REF=main
ARG DEFAULT_SKILLS="excalidraw-diagrams"
ADD https://github.com/johntrimble/agent-skills.git#${AGENT_SKILLS_REF}:skills /src
RUN mkdir /skills \
    && for s in $DEFAULT_SKILLS; do \
         test -f "/src/$s/SKILL.md" || { echo "no skill $s in agent-skills" >&2; exit 1; }; \
         cp -a "/src/$s" /skills/; \
       done

FROM ubuntu:${UBUNTU_VERSION}

ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        bat build-essential ca-certificates curl emacs-nox fd-find fzf git gnupg \
        jq less libatomic1 nano openssh-client pkg-config procps ripgrep sudo \
        tree unzip vim xz-utils \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd \
    && ln -s /usr/bin/batcat /usr/local/bin/bat \
    && rm -rf /var/lib/apt/lists/*

RUN install -d -m 0755 /etc/apt/keyrings \
    && curl -fsSL -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
       https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
       > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

COPY --from=uv /uv /uvx /usr/local/bin/
COPY --from=fj /usr/local/bin/fj /usr/local/bin/fj
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version

# Global npm tools go to /usr/local, outside every persisted path, so a
# rebuild always brings the image's versions.
ARG CODEX_VERSION=latest
ARG HINDSIGHT_VERSION=0.6.0
RUN npm install -g --no-fund --no-audit \
        "@openai/codex@${CODEX_VERSION}" \
        "@vectorize-io/hindsight-coding-agents@${HINDSIGHT_VERSION}" \
    && npm cache clean --force \
    && codex --version \
    && hindsight-coding-agents > /dev/null
ENV DEVBASE_HINDSIGHT_VERSION=${HINDSIGHT_VERSION}

# ubuntu:24.04 ships an `ubuntu` user at 1000, the UID most hosts use.
# Ubuntu's skeleton .bashrc caps history at 2000 lines; drop that so the
# limits in /etc/devbase/bashrc.sh apply.
ARG USERNAME=vscode
RUN userdel -r ubuntu \
    && sed -i '/^HISTSIZE=/d; /^HISTFILESIZE=/d' /etc/skel/.bashrc \
    && groupadd -g 1000 "$USERNAME" \
    && useradd -u 1000 -g 1000 -m -s /bin/bash "$USERNAME" \
    && echo "$USERNAME ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/$USERNAME" \
    && chmod 0440 "/etc/sudoers.d/$USERNAME"

COPY rootfs/ /
# dev-init installs these into each agent's user skills directory.
COPY --from=skills /skills /usr/local/share/devbase/skills
RUN echo '. /etc/devbase/bashrc.sh' >> /etc/bash.bashrc

# Mount points for the persist and cache volumes, created here so a fresh named
# volume copies this ownership instead of root's. Nothing else may be put
# under them: a volume hides whatever the image has at its mount point.
RUN install -d -o "$USERNAME" -g "$USERNAME" -m 0755 /workspaces /opt/venv /opt/python \
    && install -d -o "$USERNAME" -g "$USERNAME" -m 0700 \
       "/home/$USERNAME/.persist" "/home/$USERNAME/.cache"

ENV DEVCONTAINER=true \
    DEVBASE_TIER=supervised \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_INSTALL_DIR=/opt/python \
    UV_PYTHON_PREFERENCE=only-managed \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:/home/${USERNAME}/.local/bin:${PATH} \
    CLAUDE_CONFIG_DIR=/home/${USERNAME}/.claude \
    HISTFILE=/home/${USERNAME}/.persist/bash_history

USER ${USERNAME}
WORKDIR /home/${USERNAME}

# As the runtime user, so Claude can update its own native install. That
# install lives in ~/.local (not persisted), so a rebuild resets it to this one.
ARG CLAUDE_VERSION=stable
RUN curl -fsSL -o /tmp/install-claude.sh https://claude.ai/install.sh \
    && bash /tmp/install-claude.sh "$CLAUDE_VERSION" \
    && rm /tmp/install-claude.sh \
    && claude --version

WORKDIR /workspaces
ENTRYPOINT ["/usr/local/bin/devbase-entrypoint"]
CMD ["sleep", "infinity"]
