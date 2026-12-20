# SKILLS="a b" limits build/sync to those skills.
SKILLS ?=
DIST_REMOTE ?= git@github.com:johntrimble/agent-skills.git

.PHONY: build sync clone status clean

build:
	scripts/build.sh build $(SKILLS)

sync:
	scripts/build.sh sync $(SKILLS)

clone:
	@test -d agent-skills/.git || git clone $(DIST_REMOTE) agent-skills

status:
	git -C agent-skills status --short

clean:
	rm -rf dist
