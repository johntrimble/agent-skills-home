---
name: devcontainer
description: Set up, migrate or review a project's dev container (.devcontainer/, devcontainer.json, a compose-based dev environment) on the devbase image. Use when creating one, porting an old one, adding system packages, supporting services or other projects' mounts, choosing how much freedom a coding agent gets in it, or fixing state lost on rebuild or rename.
---

# Dev containers on devbase

Every project gets its own `.devcontainer/` whose Dockerfile builds `FROM
ghcr.io/johntrimble/devbase:1`. The image brings the user, agent CLIs, uv,
Node, and `dev-init`, which handles persistence, rename recovery and venv
syncing on every start. [references/devbase-image.md](references/devbase-image.md)
documents the image; [reference.md](reference.md) explains the rules below.
Read reference.md before departing from any of them.

## Layout

Copy [templates/devcontainer/](templates/devcontainer/) to `.devcontainer/`:

```
.devcontainer/
  devcontainer.json        VS Code / devcontainer CLI entry point
  compose.yaml             dev service, volumes, supporting services
  Dockerfile               FROM devbase + project packages + dependency layer
  tier-autonomous.yaml     optional overlays: pick at most one
  tier-infra.yaml
  host-init                writes .env (host UID/GID, project name); stubs compose.local.yaml
  compose.local.yaml.example
  .gitignore               .env, compose.local.yaml
  services/<name>/         Dockerfiles for supporting services, when needed
```

Delete the tier file not used. Keep `host-init` executable.

## Setting one up

1. **Look first.** Read any existing `.devcontainer/`, root `compose.yaml`,
   `Dockerfile`, `script/bootstrap`, `.env*`, and the project's dependency
   files. Note system packages it really needs (look for apt installs and
   native libraries), services it talks to, ports it serves, GPU use, and
   where its secrets live.
2. **Choose the tier** from how the agent will be used here. Ask if unclear.
   - *Supervised* (no overlay): agent asks permission. Host SSH agent and git
     credentials pass through; sudo works.
   - *Autonomous* (`tier-autonomous.yaml` + the commented `remoteEnv` block in
     devcontainer.json): agent runs without prompts. No privilege escalation,
     no host credentials, no secrets in env or mounts, extra mounts read-only.
     Set a repo-local git identity.
   - *Infra* (`tier-infra.yaml`): host Docker socket, cloud credentials. Root
     on the host in effect, so the agent stays supervised. Uncomment the
     Docker CLI block in the Dockerfile. It installs from Docker's own apt
     repo: Ubuntu's `docker.io` lags behind the host daemon and has no
     compose/buildx plugins.
3. **Fill in the templates.**
   - Replace `PROJECT` (devcontainer.json `name`, volume names) with the
     project's name. Use a unique, descriptive name.
   - Dockerfile: project apt packages in the root section; delete the Python
     block if there's no `pyproject.toml`. Tools a project needs go to system
     paths as root, never under `~/.persist` or `~/.cache`.
   - Python projects: add `ms-python.python` (and others as used) to
     extensions and `"python.defaultInterpreterPath": "/opt/venv/bin/python"`.
   - Supporting services go in `compose.yaml`; a service needing its own
     image gets `services/<name>/Dockerfile`. Give stateful services a named
     volume. Publish ports as `127.0.0.1:HOST:CONTAINER`, never bare.
   - GPU: `deploy.resources.reservations.devices` with `driver: nvidia` on the
     services that need it. Raise `shm_size` for multi-process data loading.
   - Secrets: an `env_file` on the service that needs them, never on the dev
     service in the autonomous tier.
   - Extra state to persist (gcloud, azure, …): `DEVBASE_PERSIST_EXTRA` in the
     dev service's `environment`.
4. **Verify.**
   ```
   .devcontainer/host-init
   docker compose -f .devcontainer/compose.yaml -f .devcontainer/compose.local.yaml config -q
   docker compose -f .devcontainer/compose.yaml -f .devcontainer/compose.local.yaml up -d --build
   docker compose -f .devcontainer/compose.yaml exec dev dev-init --wait
   ```
   Add the tier file to each command if one is used. Then tell the user to
   reopen in container (VS Code: "Rebuild Container").

## Porting an older setup

Drop: `script/bootstrap` (host-init replaces it), `.gitconfig` and
`SSH_AUTH_SOCK` mounts (VS Code forwards both), `ipc: host` (unless several
processes really share memory), `tail -f /dev/null`, entrypoints that `uv
sync || true` or remove `~/.cache`, per-tool volumes for `~/.claude`,
`~/.codex` etc., `claude-setup`/`hindsight-setup` scripts (dev-init does
both), the user-creation block, Node/uv/Claude installs, and a tracked
`.devcontainer/.env`.

Keep the project's real system packages, services and ports.

**Carry state over** before deleting old volumes (`docker volume ls`). Copy
each old agent volume into the new persist volume as the container user:

```
docker run --rm --entrypoint bash -u "$(id -u):$(id -g)" \
  -v OLD_VOLUME:/from:ro -v PROJECT-persist:/home/vscode/.persist \
  ghcr.io/johntrimble/devbase:1 \
  -c 'mkdir -p ~/.persist/home/.claude && cp -a /from/. ~/.persist/home/.claude/'
```

(`.codex`, `.hindsight` likewise.) If the workspace path changed (old setups
used `/workspace`), rename the history directory to match the new path:
`~/.claude/projects/-workspace` to `-workspaces-<dir name>`. Leave the old
volumes for the user to delete.

## Mounting other projects

Per machine, in `compose.local.yaml` (from the `.example`): long-syntax bind,
`read_only: true`, `create_host_path: false`, and `/dev/null` over each
secret file in it. Then recreate the container. Don't mount a parent
directory: it exposes every project's secrets.

## Reviewing

Check against the rules in [reference.md](reference.md). The usual defects:
state that isn't on a volume, software installed under a volume, a tier that
gives an unattended agent credentials or the Docker socket, ports published on
all interfaces, and a Python interpreter path that points nowhere.
