# Runaway tier-2 call (FAILURES.md U4)

Held-out Best run on pyinfra-dev__pyinfra-1679, 12 Dec 2026, call 4 (18:46 to 19:18 EAT).
Run files: runs/heldout/best-pyinfra-dev__pyinfra-1679_interface/.

- `ollama-server-log-full-call.txt`: the Ollama server log for that one request, without the per-second
  timing lines except the last ones. It shows the prompt (6,283 tokens), three `slot context shift` lines
  (16K context full, 8,189 oldest tokens discarded each time), and the release when Pi was stopped
  (`truncated = 1`). The last timing line gives the tokens generated (more than 28,600).
- `ollama-server-log-excerpt.txt`: 400 log lines taken while the call was still running (19:10).
