# agent-skills-home

See [README.md](README.md) for the layout and `make` targets.

- Each `skills/<name>/README.md` documents that skill's build, including any
  patches to dependencies. **On a build failure, read it first**: patch
  failures name the README section that explains them and how to fix them.
- `agent-skills/` is a separate, gitignored repo (the distribution). CI
  publishes to it on push to `main` (`.github/workflows/skills.yml`), so
  don't commit synced output there by hand. `make sync` writes into it for local
  testing; commit or push there only when asked.
- Never edit `agent-skills/skills/<name>/` for a skill built here; edit the
  sources under `skills/<name>/` and re-sync.
- The devcontainer skill's templates and image docs come from
  `images/devbase/`; edit them there. After changing the image, rebuild it and
  run `images/devbase/test/smoke` (see its README).
- excalidraw-diagrams' smoke test needs Node ^20.19 or >=22.13. If `node` on
  PATH is older, pass `DIAGRAM_NODE=<newer node>` to `make`, or the test is
  skipped (with a warning).
