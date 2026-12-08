# Lab setup checklist (macOS, Apple Silicon)

Run these in Terminal on the Mac (not in Claude's sandbox).

- [ ] Docker works: `docker run --rm hello-world`
- [ ] Docker memory >= 8 GB (12 GB if you want parallel runs): Docker settings, Resources
- [ ] `uv` installed (`brew install uv`); use it to manage a separate Python for Harbor, not system Python 3.15
- [ ] Harbor installed per docs.harborframework.com; note exact version
- [ ] Pi installed inside a container, pinned: `@earendil-works/pi-coding-agent`
- [ ] Provider keys in `.env` (copy from `.env.example`), with spending limits set
- [ ] One SWE-rebench task run end to end through Harbor; note time and whether the image runs natively on arm64 or under emulation
- [ ] Record each pool model's training cutoff (contamination check, see KNOWN_GAPS.md)
- [ ] Keep tuning_tasks.txt: every task id I tune or test on (compare with HELDOUT.md on Friday)
- [ ] Run Harbor with -n 1 (or 2) until Docker memory is raised; default is 4 concurrent trials
- [ ] `git init`, private GitHub repo, first commit

Run `scripts/check-env.sh` to see what is installed. It only reads versions.
