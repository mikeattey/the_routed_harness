"""Pi models.json for the routed harness (no Harbor imports, so scripts/install.sh can use it)."""

from __future__ import annotations

from typing import Any

OLLAMA_BASE_URL = "http://host.docker.internal:11434/v1"
OLLAMA_MODEL = "qwen3-8b-16k"
NEMOTRON = ("orfree", "nvidia/nemotron-3-ultra-550b-a55b:free")  # tier 3 for policy 1.1-1.2
GEMINI = ("google", "gemini-3.5-flash-lite")  # tier 3 from policy 1.3.0; built into Pi, reads GEMINI_API_KEY


def models_json(ollama_base_url: str = OLLAMA_BASE_URL) -> dict[str, Any]:
    """Ollama provider for tiers 1-2; OpenRouter free-tier provider for tier 3 and A."""
    return {
        "providers": {
            "ollama": {
                "baseUrl": ollama_base_url,
                "api": "openai-completions",
                "apiKey": "ollama",
                "compat": {
                    "supportsDeveloperRole": False,
                    "supportsReasoningEffort": True,
                },
                "models": [
                    {
                        "id": OLLAMA_MODEL,
                        "name": "qwen3:8b (16k ctx, local)",
                        "reasoning": True,
                        "thinkingLevelMap": {
                            "off": "none",
                            "minimal": "low",
                            "low": "low",
                            "medium": "medium",
                            "high": "high",
                        },
                        "input": ["text"],
                        "contextWindow": 16384,
                        "maxTokens": 4096,
                        # Notional price (qwen/qwen3.5-9b on OpenRouter, 12 Dec 2026).
                        # ASSUMPTION, see KNOWN_GAPS.md. Cache reads priced as input to match policy (cache_lifetime_s 0).
                        "cost": {"input": 0.083, "output": 0.122, "cacheRead": 0.083, "cacheWrite": 0.083},
                    }
                ],
            },
            "orfree": {
                "baseUrl": "https://openrouter.ai/api/v1",
                "api": "openai-completions",
                "apiKey": "$OPENROUTER_API_KEY",
                "models": [
                    {
                        "id": NEMOTRON[1],
                        "name": "Nemotron 3 Ultra 550B (free tier)",
                        "reasoning": True,
                        "input": ["text"],
                        "contextWindow": 262144,
                        # Cap output per call: the free variant allows 65536, and smaller requests
                        # are less likely to be refused.
                        "maxTokens": 16384,
                        # Notional price = the paid variant on OpenRouter, 11 Dec 2026. ASSUMPTION.
                        "cost": {"input": 0.30, "output": 1.20, "cacheRead": 0.06, "cacheWrite": 0.30},
                    }
                ],
            },
        }
    }
