# agent-skills-home

Sources for agent skills whose supporting scripts/tools need a build step.
Built output is copied into [agent-skills](https://github.com/johntrimble/agent-skills),
the repo that actually gets installed.

`agent-skills/` is that repo, cloned in place and gitignored. CI publishes to it:
on every push to `main` that touches a skill, [.github/workflows/skills.yml](.github/workflows/skills.yml)
builds all skills and commits any changed output to agent-skills. Pull requests
are built (smoke tests included) but not published. A local `make sync` is for
trying a build out; you don't need to commit it.

## Layout

```
skills/<name>/
  skill/      copied verbatim: SKILL.md, references, static files
  build       optional executable, any language; writes outputs into $OUT_DIR
  ...         sources, package.json, tests — never shipped
```

`build` runs with cwd = `skills/<name>/`, and `OUT_DIR` (the staged skill dir,
already holding `skill/`'s contents) and `SKILL_NAME` set. It decides where its
outputs land, e.g. `$OUT_DIR/scripts/tool.js`.

Each skill's own `README.md` documents its build: what it produces, any
patches to dependencies, and how to fix them when an upgrade breaks them.

Skills with no build step don't belong here — edit them directly in `agent-skills/`.

## Images

```
images/<name>/    container images; CI builds, tests and pushes them to GHCR
```

[images/devbase](images/devbase/) is the base dev container image
(`ghcr.io/johntrimble/devbase`), published by
[.github/workflows/devbase.yml](.github/workflows/devbase.yml). Its project
templates and docs are also the source for the `devcontainer` skill.

## Dev container

[.devcontainer/](.devcontainer/) is built from the devbase templates at the
infra tier: the host's Docker socket is mounted, so `docker build
images/devbase` works inside. Agents there stay supervised (the socket is root
on the host). `images/devbase/test/smoke` must still run on the host: it
bind-mounts temp directories that the host daemon can't see.

## Usage

```
make clone                 # clone agent-skills/ if missing
make build                 # stage all skills into dist/
make sync                  # build, then mirror into agent-skills/skills/
make sync SKILLS="foo bar" # just these
make status                # git status of agent-skills/
```

`sync` uses `rsync --delete`: this repo owns `agent-skills/skills/<name>/` for
every skill it builds, so hand edits there are overwritten. Skills not in
`skills/` are left alone, and so is a skill removed from `skills/`: delete it from
agent-skills by hand.

## CI publishing setup

The workflow pushes to agent-skills with a deploy key. To set it up, or to
rotate it:

```
ssh-keygen -t ed25519 -N '' -C agent-skills-home-ci -f /tmp/agent-skills-deploy
gh repo deploy-key add /tmp/agent-skills-deploy.pub -R johntrimble/agent-skills \
  --allow-write --title agent-skills-home-ci
gh secret set AGENT_SKILLS_DEPLOY_KEY -R johntrimble/agent-skills-home \
  < /tmp/agent-skills-deploy
rm /tmp/agent-skills-deploy /tmp/agent-skills-deploy.pub
```

If agent-skills' `main` is protected, let the deploy key bypass the protection.
