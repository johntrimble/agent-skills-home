# Dev container rules, and why

## Structure

**One base image, one Dockerfile per project.** Projects need different system
packages, so each keeps a Dockerfile; what they share (user, agent CLIs, uv,
Node, dev-init) comes from devbase. A copied 200-line Dockerfile drifts:
fixes land in one project and not the others, and the real differences
between projects are buried.

**Everything under `.devcontainer/`.** Compose file, Dockerfiles, scripts.
The repo root stays the project's.

**Compose even for one container.** Supporting services, per-machine
overrides (`compose.local.yaml`) and tier overlays are all extra compose
files, layered with `dockerComposeFile`.

## Start-up work

**dev-init runs from the entrypoint, not lifecycle hooks.** Hooks
(`postCreateCommand` etc.) run only under VS Code or the devcontainer CLI; the
entrypoint runs however the container is started. `postStartCommand:
dev-init --wait` only waits and reports.

**Start-up must never fail the container.** A container that won't start
can't be attached to or debugged. So dev-init records problems rather than
exiting non-zero, and also doesn't hide them: shells and `--wait` show them.

## Persistence

**Classify state.** Workspace (bind mount), caches (`~/.cache` volume,
disposable), user state (`~/.persist` volume: agent config, auth, memory,
history). Anything else is lost on rebuild, by design.

**Volume names are pinned** (`name:` on the volume), so they don't depend on
the compose project name, which follows the directory name.

**Never install under a volume's mount point.** A named volume is seeded from
the image once, when it's created, and from then on hides the image's
contents. An install there never updates again.

**Persist directories, not files.** Atomic saves replace a symlinked file.

**Renames.** The workspace path follows the directory name, so a rename moves
the project in the container, and Claude's history (keyed by path) would be
orphaned. dev-init detects the rename by inode and moves the history. A copy
of the project has a different inode and keeps separate history, though it
shares the volumes.

## Users

**Container UID = host UID**, set at build time by `devbase-set-uid` from
`MY_UID`/`MY_GID` (host-init writes them). Files the container writes into the
workspace then belong to the user. `updateRemoteUserUID` is off so VS Code
doesn't do the same thing a second way.

## Security tiers

The rule: an agent's autonomy times its reach stays bounded. A container may
let the agent run without prompts, or hold credentials, not both.

| | Supervised | Autonomous | Infra |
|---|---|---|---|
| Agent permission prompts | on | off allowed | on |
| sudo | yes | no (`no-new-privileges`) | yes |
| Host SSH agent, git credentials | yes | no (`remoteEnv`) | yes |
| Secrets in env / mounts | allowed | no | allowed |
| Docker socket | no | no | yes |
| Other projects mounted | ro, rw if needed | ro only, secrets masked | ro |

The Docker socket is root on the host: anything that can reach it can start a
container that mounts `/`. Mounting a parent directory exposes every other
project's `.env`.

Limits of the autonomous tier: VS Code's IPC sockets (used for the browser
bridge, `code`, and its credential helper) remain in the container; the
`remoteEnv` block only stops git and SSH from using them. There's no egress
filtering, so anything readable can be sent out: keeping secrets out is what
protects them.

## Networking

**Publish ports on loopback** (`127.0.0.1:8000:8000`). A bare `8000:8000`
listens on every host interface, so a dev server, or a UI with auth turned
off, is reachable from the network. VS Code's `forwardPorts` is loopback-only
too.

**`shm_size` instead of `ipc: host`.** Host IPC shares the host's shared
memory namespace; most projects only needed more than 64 MB of `/dev/shm`.

## Other projects in the container

Per-machine `compose.local.yaml`, gitignored, not committed: which projects
sit beside this one differs between machines. Read-only by default.
`create_host_path: false` makes a missing source an error, where the short
syntax silently creates an empty root-owned directory. dev-init adds each to
Claude's `additionalDirectories`, since a mount alone doesn't make an agent
look there.
