# syntax=docker/dockerfile:1
FROM ghcr.io/johntrimble/devbase:1

# Project system packages. Install as root to system paths: anything put under
# ~/.persist or ~/.cache here is hidden by the volumes mounted there.
USER root
# RUN apt-get update && apt-get install -y --no-install-recommends \
#         poppler-utils \
#     && rm -rf /var/lib/apt/lists/*

# Infra tier only: Docker CLI. From Docker's apt repo, not Ubuntu's docker.io,
# which lags behind the host daemon and lacks the compose/buildx plugins.
# RUN install -m 0755 -d /etc/apt/keyrings \
#     && curl -fsSL -o /etc/apt/keyrings/docker.asc https://download.docker.com/linux/ubuntu/gpg \
#     && chmod a+r /etc/apt/keyrings/docker.asc \
#     && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
#        > /etc/apt/sources.list.d/docker.list \
#     && apt-get update && apt-get install -y --no-install-recommends \
#         docker-ce-cli docker-buildx-plugin docker-compose-plugin \
#     && rm -rf /var/lib/apt/lists/*

# Match the host user, so files in the bind-mounted workspace keep their owner.
ARG UID=1000
ARG GID=1000
RUN devbase-set-uid "$UID" "$GID"
USER vscode

# Python dependencies. Last, since this layer changes whenever the lockfile
# does. dev-init re-syncs at start, so later edits don't need a rebuild.
# Delete for projects without a pyproject.toml.
COPY --from=workspace --chown=vscode:vscode pyproject.toml uv.lock* .python-version* /tmp/project/
RUN --mount=type=cache,target=/home/vscode/.cache/uv,uid=${UID},gid=${GID} \
    cd /tmp/project && uv sync --no-install-project && rm -rf /tmp/project
