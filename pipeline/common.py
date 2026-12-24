"""Shared config, paths and the single LLM call wrapper (Groq or Anthropic), with usage + cost logging."""
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DATA.mkdir(exist_ok=True)
CFG = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))

# Local .env with GROQ_API_KEY=... or ANTHROPIC_API_KEY=... (git-ignored, never printed, never submitted)
_env = ROOT / ".env"
if _env.exists():
    for line in _env.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"'))

USAGE_LOG = DATA / "usage_log.jsonl"
CACHE = DATA / "cache"
CACHE.mkdir(exist_ok=True)
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def call_json(step: str, system: str, user: str, schema: dict, max_tokens: int = 16000) -> dict:
    """One LLM call that must return JSON matching `schema`.

    Prompt-injection defences: (1) review text only ever goes in the user turn inside <review> tags with
    < and > neutralised, and the system prompt says it is data; (2) the provider enforces the JSON schema,
    so even a hijacked response can only emit allowed labels; (3) results are validated again in code.
    """
    key = hashlib.sha1(json.dumps([CFG["model"], system, user, schema], sort_keys=True).encode()).hexdigest()
    cached = CACHE / f"{key}.json"
    if cached.exists():  # resume: a re-run never pays twice for the same call
        return json.loads(cached.read_text(encoding="utf-8"))
    fn = {"groq": _groq, "gemini": _gemini, "anthropic": _anthropic}[CFG.get("provider", "groq")]
    last_err = None
    for attempt in range(4):
        _wait_turn()
        try:
            text, usage, secs = fn(system, user, schema, max_tokens)
        except _Retry as e:
            last_err = e
            time.sleep(e.wait)
            continue
        _log(step, usage, secs)
        try:
            out = json.loads(text)
        except json.JSONDecodeError as e:
            last_err = e
            continue
        cached.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        return out
    raise RuntimeError(f"{step}: no usable output after retries ({last_err})")


_last_call = [0.0]


def _wait_turn():
    """Simple pacing for free tiers: at most one call every `min_seconds_between_calls`."""
    gap = CFG.get("min_seconds_between_calls", 0) - (time.time() - _last_call[0])
    if gap > 0:
        time.sleep(gap)
    _last_call[0] = time.time()


class DailyLimit(SystemExit):
    pass


class _Retry(Exception):
    def __init__(self, msg, wait):
        super().__init__(msg)
        self.wait = wait


def _groq(system, user, schema, max_tokens):
    key = os.environ.get("GROQ_API_KEY")
    if not key:
        raise SystemExit(f"No GROQ_API_KEY. Put GROQ_API_KEY=gsk_... in {ROOT / '.env'} and retry.")
    body = {
        "model": CFG["model"], "max_completion_tokens": max_tokens, "temperature": 0,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "response_format": {"type": "json_schema", "json_schema": {"name": "out", "strict": True, "schema": schema}},
    }
    if CFG.get("reasoning_effort"):
        body["reasoning_effort"] = CFG["reasoning_effort"]
    req = urllib.request.Request(GROQ_URL, data=json.dumps(body).encode(), headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "review-pipeline/0.1"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            d = json.load(r)
            _pace(r.headers)
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:300]
        if e.code == 429:
            wait = float(e.headers.get("retry-after") or 30)
            if "per day" in msg or wait > 600:
                raise DailyLimit(f"Groq daily limit reached for {CFG['model']} ({'tokens' if 'TPD' in msg else 'requests'} "
                                 f"per day). Finished calls are cached in data/cache; re-run later to resume. {msg[:160]}")
            print(f"  rate limited, waiting {wait:.0f}s")
            raise _Retry(msg, wait + 1)
        if e.code == 401:
            raise SystemExit("Groq rejected the key (401). Check GROQ_API_KEY in .env.")
        if "json_validate_failed" in msg or "failed_generation" in msg or "does not match" in msg:
            # Invalid JSON is billed but retrying the identical request usually fails again:
            # give up on this request and let the caller split the batch smaller.
            raise RuntimeError(f"schema_failed: {msg[:120]}")
        if e.code >= 500:
            raise _Retry(msg, 3)
        raise RuntimeError(f"Groq {e.code}: {msg}")
    except (urllib.error.URLError, TimeoutError) as e:
        raise _Retry(str(e), 5)
    choice = d["choices"][0]
    if choice.get("finish_reason") not in ("stop", None):
        raise _Retry(f"finish_reason={choice.get('finish_reason')}", 1)
    u = d.get("usage", {})
    return choice["message"]["content"], {"in": u.get("prompt_tokens", 0), "out": u.get("completion_tokens", 0)}, time.time() - t0


def _gemini(system, user, schema, max_tokens):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise SystemExit(f"No GEMINI_API_KEY. Put GEMINI_API_KEY=... in {ROOT / '.env'} and retry.")
    gen = {"temperature": 0, "maxOutputTokens": max_tokens, "responseMimeType": "application/json",
           "responseJsonSchema": schema}
    if "thinking_budget" in CFG:
        gen["thinkingConfig"] = {"thinkingBudget": CFG["thinking_budget"]}
    body = {"systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}], "generationConfig": gen}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{CFG['model']}:generateContent"
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={
        "x-goog-api-key": key, "Content-Type": "application/json", "User-Agent": "review-pipeline/0.1"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            d = json.load(r)
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")[:400]
        if e.code == 429:
            if "PerDay" in msg or "per day" in msg.lower():
                raise DailyLimit(f"Gemini daily quota reached for {CFG['model']}. Finished calls are cached; "
                                 f"re-run later to resume. {msg[:160]}")
            print("  rate limited, waiting 30s")
            raise _Retry(msg, 30)
        if e.code in (401, 403):
            raise SystemExit(f"Gemini rejected the key ({e.code}). Check GEMINI_API_KEY in .env. {msg[:160]}")
        if e.code >= 500:
            raise _Retry(msg, 5)
        raise RuntimeError(f"Gemini {e.code}: {msg}")
    except (urllib.error.URLError, TimeoutError) as e:
        raise _Retry(str(e), 5)
    cand = (d.get("candidates") or [{}])[0]
    if cand.get("finishReason") not in ("STOP", None):  # MAX_TOKENS, SAFETY, ...
        raise RuntimeError(f"schema_failed: finishReason={cand.get('finishReason')}")
    text = "".join(p.get("text", "") for p in cand.get("content", {}).get("parts", []) if not p.get("thought"))
    u = d.get("usageMetadata", {})
    out = u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0)
    return text, {"in": u.get("promptTokenCount", 0), "out": out}, time.time() - t0


def _pace(h):
    """Stay under the tokens-per-minute limit instead of hitting 429s."""
    try:
        remaining = int(h.get("x-ratelimit-remaining-tokens", 99999))
        reset = h.get("x-ratelimit-reset-tokens", "0s")
        secs = float(reset[:-2]) / 1000 if reset.endswith("ms") else _dur(reset)
        if remaining < CFG.get("min_tokens_headroom", 7000):
            time.sleep(min(secs + 0.5, 65))
    except (ValueError, TypeError):
        pass


def _dur(s: str) -> float:
    total, num = 0.0, ""
    for ch in s:
        if ch.isdigit() or ch == ".":
            num += ch
        else:
            total += float(num or 0) * {"h": 3600, "m": 60, "s": 1}.get(ch, 0)
            num = ""
    return total


def _anthropic(system, user, schema, max_tokens):
    import anthropic
    client = anthropic.Anthropic()
    t0 = time.time()
    try:
        resp = client.messages.create(
            model=CFG["model"], max_tokens=max_tokens,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
            output_config={"effort": CFG.get("effort", "low"), "format": {"type": "json_schema", "schema": schema}})
    except anthropic.RateLimitError as e:
        raise _Retry(str(e), 20)
    except anthropic.APIConnectionError as e:
        raise _Retry(str(e), 5)
    if resp.stop_reason != "end_turn":
        raise _Retry(f"stop_reason={resp.stop_reason}", 1)
    text = next(b.text for b in reversed(resp.content) if b.type == "text")
    return text, {"in": resp.usage.input_tokens, "out": resp.usage.output_tokens}, time.time() - t0


def _log(step, usage, secs):
    pin, pout = CFG["price_per_million"][CFG["model"]] if CFG["model"] in CFG.get("price_per_million", {}) else (0, 0)
    with USAGE_LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps({"step": step, "model": CFG["model"], "in": usage["in"], "out": usage["out"],
                            "secs": round(secs, 2), "usd": round((usage["in"] * pin + usage["out"] * pout) / 1e6, 6)}) + "\n")
