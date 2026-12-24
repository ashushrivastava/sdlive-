"""Home page workspace: fetch the newest reviews, triage, then analyse in small batches with live progress.

  python -m pipeline.workspace fetch --sd 200 --apps com.cricbuzz.android --per-app 25
  python -m pipeline.workspace run --batch 10

Files (data/workspace/): raw.csv (fetched), progress.json (live state), stop (flag to stop after a batch).
When the AI step finishes, results replace the main analysis (tagged.csv, groups, top actions, replies).
The previous analysis is copied to data/runs/<time>/ first, and reply decisions already made are kept.
"""
import hashlib
import json
import re
import shutil
import sys
import time
from datetime import datetime

import pandas as pd

from pipeline.common import CFG, DATA

WS = DATA / "workspace"
RAW = WS / "raw.csv"
PROGRESS = WS / "progress.json"
STOP = WS / "stop"
LOCK = DATA / "run.lock"
W = CFG.get("workspace", {})


# ---------- triage (no AI)
def triage(df: pd.DataFrame) -> pd.DataFrame:
    """routine = rated 4 or 5 stars, very short, and no risk word. Everything else goes to the AI,
    so a short low-star review such as "bad app" is always read by the AI."""
    words = [w.lower() for w in W.get("risk_words", [])]
    pat = re.compile(r"\b(" + "|".join(re.escape(w) for w in words) + r")", re.I) if words else None
    out = df.copy()
    n = out["text"].fillna("").str.split().str.len().fillna(0)
    risky = out["text"].fillna("").map(lambda t: bool(pat.search(t)) if pat else False)
    happy = out["rating"] >= W.get("routine_min_rating", 4)
    routine = happy & (n <= W.get("routine_max_words", 3)) & ~risky
    out["triage"] = routine.map({True: "routine", False: "analyse"})
    out["triage_reason"] = [
        (f"{int(st)} stars, {'no text' if k == 0 else f'{int(k)} word' + ('s' if k != 1 else '')}, no risk words") if r
        else f"{int(st)} star{'s' if st != 1 else ''}: low ratings always go to the AI" if not h
        else "Mentions a risk word" if rk else "Has enough detail"
        for k, st, r, rk, h in zip(n, out["rating"], routine, risky, happy)]
    return out


def _rule_tags(df: pd.DataFrame) -> pd.DataFrame:
    """Tags for routine reviews without calling the AI."""
    t = df.copy()
    t["language"] = "unknown"
    t["english_gist"] = ""
    t["issue_type"] = (t["rating"] >= 4).map({True: "praise", False: "other"})
    t["feature"], t["sport"] = "app_general", "unspecified"
    t["severity"] = (t["rating"] >= 4).map({True: "none", False: "low"})
    t["problem"] = ""
    for c in ["is_spam", "sarcasm", "injection_attempt", "needs_reply", "needs_human_check"]:
        t[c] = False
    t["confidence"] = 1.0
    t["tagged_by"] = "rule"
    return t


# ---------- fetch
def fetch(sd: int, apps: list[str], per_app: int) -> pd.DataFrame:
    from pipeline.collect import _anonymise, _pull
    c = CFG["collect"]
    rows = [_anonymise(r, c["primary_app"]) for r in _pull(c["primary_app"], sd, c["country"], c["lang"])]
    for app in apps:
        got = [r for r in _pull(app, 400, c["country"], c["lang"])
               if r["score"] <= c["similar_app_max_rating"]
               and len((r["content"] or "").split()) >= c["similar_app_min_words"]]
        rows += [_anonymise(r, app) for r in got[:per_app]]
    raw = pd.DataFrame(rows).drop_duplicates("review_id")
    raw["words"] = raw["text"].str.split().str.len().fillna(0).astype(int)
    raw["source"] = (raw["app"] == c["primary_app"]).map({True: "sd_live", False: "similar_app"})
    norm = raw["text"].str.lower().str.replace(r"[^a-z0-9\u0900-\u097f ]", "", regex=True).str.split().str[:12].str.join(" ")
    raw["template_dup_count"] = norm.map(norm[raw["words"] >= 8].value_counts()).fillna(1).astype(int)
    raw = triage(raw).sort_values(["source", "date"], ascending=[True, False]).reset_index(drop=True)
    WS.mkdir(parents=True, exist_ok=True)
    raw.to_csv(RAW, index=False)
    PROGRESS.unlink(missing_ok=True)
    (WS / "results.csv").unlink(missing_ok=True)
    (WS / "fetch.json").write_text(json.dumps({"at": datetime.now().isoformat(timespec="seconds"), "sd": sd,
                                               "apps": apps, "per_app": per_app}), encoding="utf-8")
    return raw


# ---------- run
def _save(state: dict):
    state["updated"] = datetime.now().isoformat(timespec="seconds")
    PROGRESS.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")


def run(batch: int):
    from pipeline import cluster_rank, replies, tag
    raw = triage(pd.read_csv(RAW))
    routine, todo = raw[raw["triage"] == "routine"], raw[raw["triage"] == "analyse"]
    chunks = [todo.iloc[i:i + batch] for i in range(0, len(todo), batch)]
    st = {"status": "running", "step": "Tagging with AI", "batch_size": batch, "total": len(raw),
          "routine": len(routine), "to_analyse": len(todo), "analysed": 0, "batches_done": 0,
          "batches_total": len(chunks), "started": datetime.now().isoformat(timespec="seconds"), "log": [],
          "message": ""}
    st["log"].append(f"{len(routine)} routine reviews tagged by rule, no AI call")
    _save(st)
    results = [_rule_tags(routine)]
    pd.concat(results).to_csv(WS / "results.csv", index=False)
    tag.CFG["batch_size"] = batch          # tag_frame batches by this; one chunk = one call
    stopped = False
    for i, ch in enumerate(chunks, 1):
        if STOP.exists():
            stopped = True
            break
        t0 = time.time()
        res = tag.tag_frame(ch, step="tag")
        res["tagged_by"] = "ai"
        results.append(res)
        pd.concat(results).to_csv(WS / "results.csv", index=False)
        st["analysed"] += len(ch)
        st["batches_done"] = i
        st["log"].append(f"Batch {i}/{len(chunks)}: {len(ch)} reviews in {time.time() - t0:.0f}s")
        _save(st)
    STOP.unlink(missing_ok=True)
    tagged = pd.concat(results, ignore_index=True)
    if stopped:
        st["log"].append(f"Stopped after batch {st['batches_done']}; the rest stay untagged")

    # replace the main analysis, keeping a copy of the previous one
    keep = DATA / "runs" / datetime.now().strftime("%Y%m%d-%H%M%S")
    keep.mkdir(parents=True, exist_ok=True)
    for f in ["raw_reviews.csv", "reviews.csv", "tagged.csv", "groups.json", "clusters.csv", "top_actions.json", "replies.csv"]:
        if (DATA / f).exists():
            shutil.copy2(DATA / f, keep / f)
    st["log"].append(f"Previous analysis saved to data/runs/{keep.name}")
    raw.drop(columns=["triage", "triage_reason"]).to_csv(DATA / "raw_reviews.csv", index=False)
    todo.drop(columns=["triage", "triage_reason"]).to_csv(DATA / "reviews.csv", index=False)
    tagged.to_csv(DATA / "tagged.csv", index=False)

    st["step"] = "Grouping problems and ranking"
    _save(st)
    try:
        top = cluster_rank.run()
        st["log"].append(f"Grouped problems; {len(top)} ranked actions")
        singles = json.loads((DATA / "single_reports.json").read_text(encoding="utf-8")) \
            if (DATA / "single_reports.json").exists() else []
        if singles:
            st["log"].append(f"{len(singles)} problem{'s' if len(singles) != 1 else ''} reported by a single SD Live review (listed on Home and Top 5)")
        if not top and not singles:
            st["message"] = "No SD Live problems found in these reviews."
    except Exception as e:  # e.g. nothing to group in a tiny fetch
        st["log"].append(f"Grouping skipped: {str(e)[:120]}")
    st["step"] = "Drafting replies"
    _save(st)
    try:
        rep = replies.run()
        st["log"].append(f"{len(rep)} reply drafts waiting for approval")
    except Exception as e:
        st["log"].append(f"Reply drafts skipped: {str(e)[:120]}")
    st.update(status="stopped" if stopped else "done", step="Finished")
    _save(st)


if __name__ == "__main__":
    args = sys.argv[1:]
    get = lambda k, d: args[args.index(k) + 1] if k in args else d
    if args and args[0] == "fetch":
        apps = [a for a in get("--apps", "").split(",") if a]
        df = fetch(int(get("--sd", 100)), apps, int(get("--per-app", 25)))
        print(f"fetched {len(df)}")
    elif args and args[0] == "run":
        LOCK.write_text(str(time.time()))
        try:
            run(int(get("--batch", W.get("default_batch", 10))))
        except BaseException as e:
            st = json.loads(PROGRESS.read_text(encoding="utf-8")) if PROGRESS.exists() else {"log": []}
            st.update(status="failed", step="Failed", message=str(e)[:300])
            _save(st)
            raise
        finally:
            LOCK.unlink(missing_ok=True)
