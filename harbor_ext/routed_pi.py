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
                f"{thinking}{cap}"
                '3>&- 2>&1; echo "$?" >&3; } | '
                f"node -e {shlex.quote(_PI_LOG_FILTER)} 3>&- > {log_path}"
                ") || status=$?; "
                'if [ "$status" != 0 ]; then '
                f"tail -c 8192 {log_path} >&2; "
                'exit "${status:-1}"; fi; }'
            ),
            env=env,
        )
