# devcontainer build

The skill's `templates/devcontainer/` and `references/devbase-image.md` are
copied from [images/devbase](../../images/devbase/) by [build](build), so the
skill and the image can't disagree. Edit them there, not in the skill.

A template change that existing projects depend on needs the image's major
`VERSION` bumped too, since projects use the `:1`-style tag.
