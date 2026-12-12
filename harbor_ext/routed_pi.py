"""Harbor agent that runs Pi 1.8.0 in one of three configurations.

  A    : Pi pinned to the premium model (google/gemini-3.5-flash-lite, Google AI Studio free key),
         no plugin. History: Claude Sonnet 5.5 (OpenRouter credit ran out), then Nemotron 3 Ultra free
         (OpenRouter free-models-per-day cap), then Gemini from 12 Dec 2026.
  B    : Pi pinned to the cheap model (local qwen3:8b via Ollama, thinking off), no plugin.
  best : Pi with the routed-harness plugin loaded, model routed/auto.

Usage (from the repo root):
  harbor run -t swe-rebench/<id> -a harbor_ext.routed_pi:RoutedPi \
      --ak version=1.8.0 --ak variant=best -m routed/auto \
      -o runs/heldout --job-name best-<id>    (GEMINI_API_KEY in the environment for A and best)

The plugin directory (plugin/) is uploaded into Pi's extensions folder inside
the task container. Decision records are written under the agent logs dir
(routed/), so Harbor downloads them with the rest of the trial.
"""

from __future__ import annotations

import json
import shlex
import uuid
from pathlib import Path, PurePosixPath
from typing import Any, Literal

from pydantic import Field

from harbor.agents.installed.pi import (
    _PI_LOG_FILTER,
    _REMOTE_PI_CONFIG_DIR,
    Pi,
    PiOptions,
)
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

REPO_ROOT = Path(__file__).resolve().parent.parent
PLUGIN_DIR = REPO_ROOT / "plugin"
REMOTE_EXT_DIR = _REMOTE_PI_CONFIG_DIR / "extensions" / "routed-harness"

from harbor_ext.models_config import GEMINI, OLLAMA_BASE_URL, OLLAMA_MODEL, models_json

CONFIG_MODELS = {
    "A": GEMINI,
    "B": ("ollama", OLLAMA_MODEL),
    "best": ("routed", "auto"),
}


NODE_VERSION = "22.24.0"  # the version nvm installed for the B runs
NODE_TGZ = REPO_ROOT / "dev" / "cache" / f"node-v{NODE_VERSION}-linux-x64.tar.gz"  # git-ignored
NODE_URL = f"https://nodejs.org/dist/v{NODE_VERSION}/node-v{NODE_VERSION}-linux-x64.tar.gz"


# Gemini free tier: 15 requests per minute per model. Pi does not wait out a 429 by default, so
# A and best get the same two guards: a throttle (about 12 requests and 200k input tokens per 60 s)
# and provider-level retries that honour the server's retry delay. B is local and needs neither.
RATE_LIMIT_PER_MIN = 12  # observed to let one extra request through, so 12 keeps us <= 13 of 15
RATE_LIMIT_TOKENS_PER_MIN = 120_000  # Gemini free tier allows 250,000; 200,000 by estimate still hit it (runs/heldout A-hermes, 18:16)
RATE_LIMIT_EXTENSION = """export default function (pi: any) {
  const limit = %d, tokenLimit = %d, windowMs = 60_000;
  const sent: { t: number; tok: number }[] = [];
  pi.on("before_provider_request", async (event: any) => {
    // Rough input size: serialized request characters / 3.5 (all prompt tokens count, cached or not).
    let tok = 0;
    try { tok = Math.ceil(JSON.stringify(event?.payload ?? "").length / 3.5); } catch { tok = 0; }
    for (;;) {
      const now = Date.now();
      while (sent.length && now - sent[0].t >= windowMs) sent.shift();
      const used = sent.reduce((n, s) => n + s.tok, 0);
      if (sent.length === 0 || (sent.length < limit && used + tok <= tokenLimit)) { sent.push({ t: now, tok }); return undefined; }
      await new Promise((r) => setTimeout(r, windowMs - (now - sent[0].t) + 250));
    }
  });
}
""" % (RATE_LIMIT_PER_MIN, RATE_LIMIT_TOKENS_PER_MIN)
# Agent-level retries ride out short network drops too (a DNS outage at 18:18 EAT ended a run after
# Pi's default 3 quick retries: runs/heldout-netfail/).
PI_SETTINGS = {"retry": {"enabled": True, "maxRetries": 8, "baseDelayMs": 5000, "maxAgentDelayMs": 60000,
                         "provider": {"maxRetries": 4, "maxRetryDelayMs": 70000}}}


class RoutedPiOptions(PiOptions):
    variant: Literal["A", "B", "best"] = Field(default="best")
    engine: Literal["rules", "arch_router"] = Field(default="rules")


class RoutedPi(Pi):
    options_model = RoutedPiOptions
    options: RoutedPiOptions

    @classmethod
    def check_model_credentials(cls, connection, *, kwargs, env, explicit_env=None):
        # Credentials are checked in run(); the -m value is only a label here.
        return None

    async def install(self, environment: BaseEnvironment) -> None:
        """Install Node and Pi without nvm or GitHub.

        Harbor's Pi adapter installs Node through nvm (a git clone from GitHub) in every fresh task
        container; under x86 emulation on a flaky connection that clone stalled or failed
        (runs/heldout-netfail/). Here Node is downloaded once to the host and uploaded, and only
        Pi itself comes from npm. A shim at ~/.nvm/nvm.sh puts Node on PATH, so the adapter's
        '. ~/.nvm/nvm.sh; pi ...' commands work unchanged.
        """
        if not NODE_TGZ.exists():
            import urllib.request
            NODE_TGZ.parent.mkdir(parents=True, exist_ok=True)
            tmp = NODE_TGZ.with_suffix(".part")
            urllib.request.urlretrieve(NODE_URL, tmp)
            tmp.rename(NODE_TGZ)
        await environment.upload_file(NODE_TGZ, "/tmp/node.tar.gz")
        await self.exec_as_root(
            environment,
            command="set -e; mkdir -p /opt/node && tar -xzf /tmp/node.tar.gz --strip-components=1 -C /opt/node && rm -f /tmp/node.tar.gz",
        )
        if environment.default_user is not None:
            await self.exec_as_root(environment, command=f"chown -R {shlex.quote(str(environment.default_user))} /opt/node")
        version = self._version or "1.8.0"
        await self.exec_as_agent(
            environment,
            command=(
                "set -e; mkdir -p ~/.nvm && echo 'export PATH=/opt/node/bin:$PATH' > ~/.nvm/nvm.sh && . ~/.nvm/nvm.sh && "
                f"for i in 1 2 3; do npm install -g --ignore-scripts {self._package_name()}@{version} && break; "
                'echo "npm install failed (attempt $i)" >&2; sleep 5; done; pi --version'
            ),
        )

    async def _upload_plugin(self, environment: BaseEnvironment) -> None:
        await self.exec_as_agent(
            environment,
            command=f"mkdir -p {shlex.quote(REMOTE_EXT_DIR.as_posix())}",
        )
        for path in sorted(PLUGIN_DIR.rglob("*")):
            if path.is_dir() or "tests" in path.parts or path.suffix not in {".ts", ".json"}:
                continue
            rel = path.relative_to(PLUGIN_DIR).as_posix()
            remote = (REMOTE_EXT_DIR / rel).as_posix()
            await self.exec_as_agent(
                environment,
                command=f"mkdir -p {shlex.quote(str(PurePosixPath(remote).parent))}",
            )
            await environment.upload_file(path, remote)

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        config = self.options.variant
        provider, model_id = CONFIG_MODELS[config]

        env: dict[str, str] = {}
        if config in ("A", "best"):
            key = self._get_env("GEMINI_API_KEY")
            if not key:
                raise ValueError("GEMINI_API_KEY is required for config A and best")
            env["GEMINI_API_KEY"] = key

        await self._ensure_config_dir(environment)
        await self._write_custom_models_json(environment, models_json())

        trace_dir = self.environment_logs_dir / "routed"
        if config == "best":
            await self._upload_plugin(environment)
            env.update(
                {
                    "ROUTED_ENGINE": self.options.engine,
                    "ROUTED_TRACE_DIR": str(trace_dir),
                    "ROUTED_HARBOR_RUN": "1",
                    "ROUTED_HARBOR_CONFIG": config,
                    "OLLAMA_URL": OLLAMA_BASE_URL.removesuffix("/v1"),
                }
            )
        else:
            # A and B run with no extensions at all.
            await self.exec_as_agent(
                environment,
                command=f"rm -rf {shlex.quote((_REMOTE_PI_CONFIG_DIR / 'extensions').as_posix())}",
            )

        # Call cap (--ak max_turns=N): Harbor's own max-turns extension aborts Pi after N model turns.
        # Same cap for A, B and best; a run that hits it is reported as capped (quota-limited).
        cap = ""
        if self.options.max_turns is not None:
            cap = f"--extension {shlex.quote(await self._write_max_turns_extension(environment, self.options.max_turns))} "

        throttle = ""
        if config in ("A", "best"):
            ext_path = (_REMOTE_PI_CONFIG_DIR / "rate-limit.ts").as_posix()
            await self._upload_config_text(environment, content=RATE_LIMIT_EXTENSION, remote_path=ext_path, filename="rate-limit.ts")
            await self._upload_config_text(environment, content=json.dumps(PI_SETTINGS) + "\n",
                                           remote_path=(_REMOTE_PI_CONFIG_DIR / "settings.json").as_posix(), filename="settings.json")
            throttle = f"--extension {shlex.quote(ext_path)} "

        thinking = ""
        if config == "B":
            thinking = "--thinking off "
        elif config == "A":
            thinking = "--thinking medium "

        output_path = self.environment_logs_dir / self._OUTPUT_FILENAME
        session_dir = self.environment_logs_dir / self._SESSIONS_DIRECTORY
        self._session_usage_start = {}

        var = f"pi_instruction_{uuid.uuid4().hex}"
        env[var.upper()] = instruction
        log_path = shlex.quote(str(output_path))
        await self.exec_as_agent(
            environment,
            command=(
                f'{var}="${var.upper()}"; unset {var.upper()}; '
                ". ~/.nvm/nvm.sh; "
                f"mkdir -p {shlex.quote(str(session_dir))} {shlex.quote(str(trace_dir))} && "
                "{ status=$(exec 3>&1; { "
                f'printf "%s" "${var}" | '
                f"PI_CODING_AGENT_DIR={shlex.quote(_REMOTE_PI_CONFIG_DIR.as_posix())} "
                "pi --print --mode json "
                f"--session-dir {shlex.quote(str(session_dir))} "
                f"--provider {shlex.quote(provider)} --model {shlex.quote(model_id)} "
                f"{thinking}{cap}{throttle}"
                '3>&- 2>&1; echo "$?" >&3; } | '
                f"node -e {shlex.quote(_PI_LOG_FILTER)} 3>&- > {log_path}"
                ") || status=$?; "
                'if [ "$status" != 0 ]; then '
                f"tail -c 8192 {log_path} >&2; "
                'exit "${status:-1}"; fi; }'
            ),
            env=env,
        )
