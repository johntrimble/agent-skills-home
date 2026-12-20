# devbase

Base image for dev containers: `ghcr.io/johntrimble/devbase:1`. Projects build
`FROM` it in their own Dockerfile, adding system packages and a dependency
layer. [templates/devcontainer/](templates/devcontainer/) is the starting
`.devcontainer/` for a project; the `devcontainer` skill sets one up from it.

## Tags

| Tag | Meaning |
|---|---|
| `1` | Current build of major version 1. Projects use this. Moves weekly. |
| `1-YYYYMMDD` | Immutable dated build, to pin or roll back to. |
| `latest`, `sha-…` | Newest build; exact commit. |

Bump [VERSION](VERSION) for changes that break projects: the dev-init
contract below, the user, paths, or the templates' expectations.

## What's in it

Ubuntu 24.04; user `vscode` (UID 1000, passwordless sudo); Claude Code (native
install, in `~/.local`), Codex, Hindsight, Node, npm, uv, gh, fj, git,
build-essential, ripgrep, fd, fzf, bat, jq, editors.

Default agent skills, from the published
[agent-skills](https://github.com/johntrimble/agent-skills) repo at build time
(`excalidraw-diagrams`; build args `DEFAULT_SKILLS` and `AGENT_SKILLS_REF`).
They sit in `/usr/local/share/devbase/skills`; dev-init installs them for
Claude and Codex.

Python comes from uv, not apt: `UV_PROJECT_ENVIRONMENT=/opt/venv`,
interpreters in `/opt/python` (`UV_PYTHON_PREFERENCE=only-managed`), both owned
by the user. `/opt/venv/bin` is first on `PATH`.

## Persistence

Two volumes, mounted by the project's compose file:

- `~/.persist`: state that must survive a rebuild. dev-init symlinks these
  `$HOME` directories into it: `.claude`, `.codex`, `.hindsight`, `.agents`,
  `.config/gh`, `.local/share/forgejo-cli`, plus `DEVBASE_PERSIST_EXTRA`. Bash
  history is `~/.persist/bash_history`.
- `~/.cache`: caches (uv, npm, …). Safe to delete.

Rules the layout depends on:

- **Never install software under a volume mount point.** A volume is seeded
  from the image only when it's first created, and hides the image's copy from
  then on. That's why Claude's install in `~/.local` is not persisted.
- **Persist directories, not files.** Tools that save atomically replace a
  symlinked file with a regular one. `CLAUDE_CONFIG_DIR` is set so
  `.claude.json` lives inside `~/.claude` instead of beside it.

## dev-init

The entrypoint runs `dev-init` on every start, so it works the same in VS
Code, the devcontainer CLI, and plain `docker compose`. It never stops the
container from starting. Problems go to `/tmp/devbase/status` and are shown by
interactive shells and by `dev-init --wait` (the templates' `postStartCommand`,
which also makes VS Code wait for it). Full log: `/tmp/devbase/log`.

Steps, each idempotent:

1. Check the container UID owns `$HOME`, and that `~/.persist` is a volume.
2. Link the persisted directories.
3. **Follow a renamed project.** Claude keys history by path. The volume
   records the path each workspace inode was last mounted at; if a workspace
   reappears under a new path (a rename keeps the inode; a copy doesn't),
   `~/.claude/projects/<old>` moves to `<new>`, a symlink is left at the old
   name, and the `.claude.json` project entry is copied. Assumes Claude's key
   is the path with every non-alphanumeric character replaced by `-`.
4. Merge `/etc/devbase/claude-settings.json` and `DEVBASE_CLAUDE_SETTINGS`
   under the user's Claude settings (the user's values win).
5. Add other directories under `/workspaces` to Claude's
   `permissions.additionalDirectories`, removing ones it added that are gone.
6. Wire Hindsight, if `HINDSIGHT_SERVER_MODE` or `HINDSIGHT_API_TOKEN` is set.
7. Copy the image's default skills into `~/.claude/skills` and
   `~/.agents/skills` (Codex). Copies it made carry a `.devbase-skill` marker:
   they are refreshed when the image's version changes and removed when the
   image drops the skill. A skill of the same name without the marker is the
   user's own and is left alone.
8. `uv sync`, if the workspace has a `pyproject.toml` and it, `uv.lock` or
   `.python-version` changed since the last sync.

| Variable | Default | |
|---|---|---|
| `DEVBASE_WORKSPACE` | `$PWD` | Project path in the container |
| `DEVBASE_PERSIST_EXTRA` | | More `$HOME`-relative directories to persist, space-separated (e.g. `.config/gcloud .azure`) |
| `DEVBASE_CLAUDE_SETTINGS` | `{}` | JSON merged under the user's Claude settings |
| `DEVBASE_HINDSIGHT_HARNESSES` | `claude-code codex` | Agents to wire Hindsight into |
| `DEVBASE_SKILLS` | `1` | `0` to skip installing default skills (existing copies stay) |
| `DEVBASE_UV_SYNC` | `1` | `0` to skip `uv sync` |
| `DEVBASE_TIER` | `supervised` | Set by the tier overlays; informational |

## Helpers

- `devbase-set-uid UID GID` (root, build time): renumber `vscode` to the host
  user and re-own its files. A GID already taken by a system group is reused.
- `xdg-open`: forwards to `$BROWSER` (VS Code's browser bridge), for `fj auth
  login` and the like.

## Testing

```
docker build -t devbase:dev images/devbase
images/devbase/test/smoke devbase:dev
```

The smoke test builds a project from the templates and checks start-up,
persistence, rename and copy handling, default skills, extra mounts, and the
autonomous tier.
CI runs it before every push to GHCR.
