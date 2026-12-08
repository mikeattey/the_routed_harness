# The Routed Harness (TRP2 Week 1)

A Pi plugin that routes between models, prices every switch against the prompt cache, and explains itself to the engineer.

> Status: skeleton. Fill in before the final submission.

## Required by the final (README.md)
- [ ] One command that installs the plugin into the pinned Pi version
- [ ] One command that runs a configuration through Harbor on a list of task ids
- [x] Pi version: 1.8.0 (@earendil-works/pi-coding-agent, latest on 7 Dec 2026; pin it everywhere with --ak version=1.8.0 and do not change mid-week)
- [x] Harbor version: 0.28.0 (installed with uv tool install --python 3.12 harbor)
- [x] Agent adapter: Harbor built-in agent `pi` (harbor run -a pi); confirm Pi version via harbor agent schema pi
- [ ] Credit for any forked code (e.g. pi-jev-router, MIT), with my own parts marked

## Credits
- Engine C uses **Arch-Router-1.5B** (katanemo/Arch-Router-1.5B.gguf, Q4_K_M), Katanemo Models are licensed under the DigitalOcean Community License, Copyright 2026 DigitalOcean, LLC. All Rights Reserved. Built with DigitalOcean. Used for non-commercial coursework; the model file is not redistributed in this repo.

## Layout
| Path | Purpose |
|---|---|
| interim/ | Interim submission (world files, ADMISSION.md, SOURCES.md) |
| PREDICTIONS.md | One probability per scenario, with reasons (committed at interim) |
| POLICY.md | Policy in plain words (final) |
| DESIGN.md | Engines, routing levels, switch-cost model, compaction (max 2 pages) |
| HELDOUT.md | Shared held-out task ids, committed unchanged |
| plugin/ | The Pi plugin code and policy file |
| runs/ | Harbor outputs for A, B, Best on every held-out id |
| traces/ | JSONL decision records for Best runs |
| KNOWN_GAPS.md | Running list of gaps; keep it honest from day one |
