#!/usr/bin/env -S uv run --script --quiet
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""openrouter-pin.py - score OpenRouter providers per model and pin the best ZDR ones in opencode config.

    uv run bin/openrouter-pin.py                   # dry run: print scores + config preview
    uv run bin/openrouter-pin.py --write           # update opencode.jsonc (backup first)
    uv run bin/openrouter-pin.py --top 3           # providers per model in the order list (default 3)
    uv run bin/openrouter-pin.py --min-tps 25      # add preferred_min_throughput floor (default off)
    uv run bin/openrouter-pin.py --min-uptime 95   # uptime gate, percent (default 97)
    uv run bin/openrouter-pin.py --no-zdr openai/gpt-5.6-sol   # skip the ZDR gate for these models
    uv run bin/openrouter-pin.py --models deepseek/deepseek-v4.1-flash

Data: authenticated OpenRouter API only (throughput/latency percentiles are auth-gated).
Key: $OPENROUTER_API_KEY or opencode's auth.json.
"""

import argparse
import json
import os
import re
import shutil
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

BASE = "https://openrouter.ai"
CONFIG = Path.home() / ".config/opencode/opencode.jsonc"
OMO = Path.home() / ".config/opencode/oh-my-openagent.json"
AGENT_DIR = Path.home() / ".config/opencode/agent"
AUTH = Path.home() / ".local/share/opencode/auth.json"

WEIGHTS = {"throughput": 0.4, "latency": 0.25, "cost": 0.2, "uptime": 0.15}
ASSUMED_CACHE_HIT_RATE = 0.7
ASSUMED_OUTPUT_INPUT_RATIO = 0.03
MIN_REQS = 200
RETRYABLE_STATUS = {429, 500, 502, 503, 504}


@dataclass(frozen=True)
class Endpoint:
    provider: str
    tag: str
    status: int
    supported_parameters: list[str]
    uptime_30m: float | None
    throughput: float | None
    latency: float | None
    requests: int | None
    price_in: float
    price_out: float
    price_cache_read: float

    @classmethod
    def from_api(cls, data: dict[str, Any]) -> "Endpoint":
        workload = (data.get("perf_last_30m_by_workload") or {}).get(
            "text_generation"
        ) or {}
        pricing = data["pricing"]
        price_in = float(pricing["prompt"]) * 1e6
        cache_read = pricing.get("input_cache_read")
        return cls(
            provider=data["provider_name"],
            tag=data["tag"],
            status=data["status"],
            supported_parameters=data["supported_parameters"],
            uptime_30m=data.get("uptime_last_30m"),
            throughput=(
                workload.get("throughput") or data.get("throughput_last_30m") or {}
            ).get("p50"),
            latency=(workload.get("latency") or data.get("latency_last_30m") or {}).get(
                "p50"
            ),
            requests=workload.get("request_count"),
            price_in=price_in,
            price_out=float(pricing["completion"]) * 1e6,
            price_cache_read=float(cache_read) * 1e6
            if cache_read is not None
            else price_in,
        )


@dataclass
class Candidate:
    provider: str
    tag: str
    throughput: float
    latency: float
    requests: int
    uptime_30m: float
    effective_cost: float
    score: float = 0.0


def fetch_json(path: str, api_key: str | None = None, attempts: int = 3) -> Any:
    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(f"{BASE}{path}")
        if api_key:
            request.add_header("Authorization", f"Bearer {api_key}")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in RETRYABLE_STATUS or attempt == attempts:
                raise SystemExit(f"HTTP {error.code} for {path}") from error
        except urllib.error.URLError as error:
            if attempt == attempts:
                raise SystemExit(f"network error for {path}: {error.reason}") from error
        time.sleep(attempt)
    raise AssertionError("unreachable")


def csv_values(raw: str) -> list[str]:
    return [value.strip() for value in raw.split(",") if value.strip()]


def load_api_key() -> str:
    key = os.environ.get("OPENROUTER_API_KEY")
    if key:
        return key
    try:
        return json.loads(AUTH.read_text())["openrouter"]["key"]
    except (OSError, KeyError, json.JSONDecodeError) as error:
        raise SystemExit(
            f"no OpenRouter key in $OPENROUTER_API_KEY or {AUTH}"
        ) from error


def discover_models() -> list[str]:
    found: set[str] = set()

    def walk(value: Any) -> None:
        if isinstance(value, str):
            if value.startswith("openrouter/"):
                found.add(value.removeprefix("openrouter/"))
        elif isinstance(value, list):
            for item in value:
                walk(item)
        elif isinstance(value, dict):
            for item in value.values():
                walk(item)

    for path in (CONFIG, OMO):
        if path.exists():
            walk(json.loads(path.read_text()))
    for agent_file in AGENT_DIR.glob("*.md") if AGENT_DIR.exists() else []:
        match = re.search(r"^model:\s*(\S+)", agent_file.read_text(), re.M)
        if match and match.group(1).startswith("openrouter/"):
            found.add(match.group(1).removeprefix("openrouter/"))
    return sorted(found)


def normalize(values: list[float], invert: bool = False) -> list[float]:
    low, high = min(values), max(values)
    span = high - low
    if span == 0:
        return [1.0] * len(values)
    return [
        (high - value) / span if invert else (value - low) / span for value in values
    ]


def candidates(
    endpoints: list[Endpoint],
    zdr_tags: set[str],
    require_zdr: bool,
    require_reasoning_effort: bool,
    min_uptime: float,
) -> list[Candidate]:
    rows = []
    for endpoint in endpoints:
        if endpoint.status != 0:
            continue
        if require_zdr and endpoint.tag not in zdr_tags:
            continue
        if (
            require_reasoning_effort
            and "reasoning_effort" not in endpoint.supported_parameters
        ):
            continue
        if endpoint.throughput is None or endpoint.latency is None:
            continue
        if endpoint.uptime_30m is None or endpoint.uptime_30m < min_uptime:
            continue
        if endpoint.requests is None or endpoint.requests < MIN_REQS:
            continue
        rows.append(
            Candidate(
                provider=endpoint.provider,
                tag=endpoint.tag,
                throughput=endpoint.throughput,
                latency=endpoint.latency,
                requests=endpoint.requests,
                uptime_30m=endpoint.uptime_30m,
                effective_cost=round(
                    endpoint.price_in * (1 - ASSUMED_CACHE_HIT_RATE)
                    + endpoint.price_cache_read * ASSUMED_CACHE_HIT_RATE
                    + endpoint.price_out * ASSUMED_OUTPUT_INPUT_RATIO,
                    4,
                ),
            )
        )
    return rows


def rank(rows: list[Candidate]) -> list[Candidate]:
    if not rows:
        return []
    throughput = normalize([row.throughput for row in rows])
    latency = normalize([row.latency for row in rows], invert=True)
    cost = normalize([row.effective_cost for row in rows], invert=True)
    uptime = normalize([row.uptime_30m for row in rows])
    for index, row in enumerate(rows):
        row.score = round(
            WEIGHTS["throughput"] * throughput[index]
            + WEIGHTS["latency"] * latency[index]
            + WEIGHTS["cost"] * cost[index]
            + WEIGHTS["uptime"] * uptime[index],
            3,
        )
    return sorted(rows, key=lambda row: -row.score)


def audit(
    models: list[str], api_key: str, args: argparse.Namespace
) -> tuple[dict[str, list[str]], list[str]]:
    zdr_endpoints = fetch_json("/api/v1/endpoints/zdr", api_key)["data"]
    pinned: dict[str, list[str]] = {}
    report: list[str] = []

    for slug in models:
        raw_endpoints = fetch_json(f"/api/v1/models/{slug}/endpoints", api_key)["data"][
            "endpoints"
        ]
        endpoints = [Endpoint.from_api(item) for item in raw_endpoints]
        zdr_tags = {
            endpoint["tag"]
            for endpoint in zdr_endpoints
            if endpoint["model_id"] == slug
        }
        require_zdr = slug not in args.zdr_exempt
        require_reasoning_effort = any(
            "reasoning_effort" in endpoint.supported_parameters
            for endpoint in endpoints
        )

        rows = rank(
            candidates(
                endpoints,
                zdr_tags,
                require_zdr,
                require_reasoning_effort,
                args.min_uptime,
            )
        )
        if not rows:
            report.append(
                f"{slug}\n  no pinnable providers (need: live + {'ZDR + ' if require_zdr else ''}"
                f"stats + >={args.min_uptime:g}% uptime + >={MIN_REQS} reqs/30m)"
            )
            continue

        unique_tags = list(dict.fromkeys(row.tag for row in rows))
        pinned[slug] = unique_tags[: args.top]
        effort_note = "" if require_reasoning_effort else "  (no reasoning_effort)"
        report.append(
            f"{slug}{effort_note}{'' if require_zdr else '  [ZDR NOT ENFORCED]'}"
        )
        for row in rows[: args.top + 2]:
            report.append(
                f"  {row.score:.3f}  {row.provider:<18} {row.tag:<22} {row.throughput:>4.0f} tps  "
                f"{row.latency:>5.0f} ms  up {row.uptime_30m:.2f}%  ${row.effective_cost}/M eff  {row.requests} reqs"
            )

    return pinned, report


def build_block(
    pinned: dict[str, list[str]], exempt: set[str], min_tps: float
) -> dict[str, Any]:
    entries = {}
    for slug, tags in pinned.items():
        provider: dict[str, Any] = {"order": tags, "allow_fallbacks": True}
        if slug not in exempt:
            provider["zdr"] = True
        if min_tps > 0:
            provider["preferred_min_throughput"] = min_tps
        entries[slug] = {"options": {"provider": provider}}
    return {"provider": {"openrouter": {"models": entries}}}


def write_config(block: dict[str, Any]) -> Path:
    raw = CONFIG.read_text()
    if re.search(r"^\s*//", raw, re.M) or "/*" in raw:
        raise SystemExit(
            f"{CONFIG} contains comments; refusing to rewrite (edit by hand)"
        )
    backup = CONFIG.with_suffix(
        f".jsonc.bak-{datetime.now().strftime('%Y-%m-%dT%H-%M-%S')}"
    )
    shutil.copy2(CONFIG, backup)
    config = json.loads(raw)
    config.setdefault("provider", {}).setdefault("openrouter", {}).setdefault(
        "models", {}
    ).update(block["provider"]["openrouter"]["models"])
    CONFIG.write_text(json.dumps(config, indent=2) + "\n")
    return backup


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--write", action="store_true", help="merge the pin block into opencode.jsonc"
    )
    parser.add_argument(
        "--top", type=int, default=3, help="providers per model (default 3)"
    )
    parser.add_argument(
        "--min-tps",
        type=float,
        default=0,
        help="preferred_min_throughput floor (default off)",
    )
    parser.add_argument(
        "--min-uptime",
        type=float,
        default=97,
        help="uptime gate in percent (default 97)",
    )
    parser.add_argument(
        "--no-zdr",
        default="",
        help="comma-separated models to exempt from the ZDR gate",
    )
    parser.add_argument(
        "--models",
        default="",
        help="comma-separated model slugs (default: discover from config)",
    )
    args = parser.parse_args()

    args.zdr_exempt = set(csv_values(args.no_zdr))
    models = csv_values(args.models) or discover_models()
    if not models:
        raise SystemExit("no openrouter models found in config")

    pinned, report = audit(models, load_api_key(), args)
    print("\n".join(report))
    if not pinned:
        raise SystemExit("nothing to pin")

    block = build_block(pinned, args.zdr_exempt, args.min_tps)
    if not args.write:
        print("\n--- config preview (dry run) ---")
        print(json.dumps(block, indent=2))
        print(f"\nrerun with --write to merge into {CONFIG}")
        return

    backup = write_config(block)
    print(f"\nwrote {CONFIG} (backup: {backup})")
    print("restart opencode to pick up the new routing.")


if __name__ == "__main__":
    main()
