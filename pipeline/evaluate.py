"""Section 03 - Accuracy vs hand labels, edge-case behaviour, and cost/speed for 1,000 reviews.

Output: data/eval_report.json, data/eval_mismatches.csv, data/edge_case_results.csv
"""
import json

import pandas as pd

from pipeline.common import CFG, DATA, ROOT, USAGE_LOG
from pipeline.replies import draft
from pipeline.tag import tag_frame

FIELDS = ["issue_type", "feature", "sport", "severity"]
SEV = ["none", "low", "medium", "high", "critical"]


def accuracy() -> dict:
    gold = pd.read_csv(ROOT / "eval" / "gold_labels.csv")
    ai = pd.read_csv(DATA / "tagged.csv")
    m = gold.merge(ai[["review_id", "text", "rating", "source"] + FIELDS], on="review_id", suffixes=("_gold", "_ai"))
    rep = {"n": len(m)}
    for f in FIELDS:
        rep[f] = round((m[f + "_gold"] == m[f + "_ai"]).mean() * 100, 1)
    dist = (m["severity_gold"].map(SEV.index) - m["severity_ai"].map(SEV.index)).abs()
    rep["severity_within_one_level"] = round((dist <= 1).mean() * 100, 1)
    rep["all_four_exact"] = round(m.apply(lambda r: all(r[f + "_gold"] == r[f + "_ai"] for f in FIELDS), axis=1).mean() * 100, 1)
    # actionable vs not: does the AI agree on whether there is a problem at all?
    act = lambda s: ~s.isin(["praise", "spam_irrelevant"])
    rep["actionable_vs_not"] = round((act(m["issue_type_gold"]) == act(m["issue_type_ai"])).mean() * 100, 1)

    rows = []
    for r in m.itertuples():
        wrong = [f for f in FIELDS if getattr(r, f + "_gold") != getattr(r, f + "_ai")]
        if wrong:
            rows.append({"review_id": r.review_id, "text": r.text, "wrong_fields": ",".join(wrong),
                         **{f"{f}_gold": getattr(r, f + "_gold") for f in FIELDS},
                         **{f"{f}_ai": getattr(r, f + "_ai") for f in FIELDS}, "gold_note": r.note})
    pd.DataFrame(rows).to_csv(DATA / "eval_mismatches.csv", index=False)
    return rep


def score_gold(version: str) -> dict:
    """Tag only the 30 gold reviews with the current prompt and record accuracy (prompt iteration log)."""
    gold = pd.read_csv(ROOT / "eval" / "gold_labels.csv")
    rev = pd.read_csv(DATA / "reviews.csv")
    t = tag_frame(rev[rev["review_id"].isin(gold["review_id"])], step="gold_" + version)
    (DATA / "eval_runs").mkdir(exist_ok=True)
    t.to_csv(DATA / "eval_runs" / f"gold_{version}.csv", index=False)
    m = gold.merge(t[["review_id"] + FIELDS], on="review_id", suffixes=("_gold", "_ai"))
    acc = {f: round((m[f + "_gold"] == m[f + "_ai"]).mean() * 100, 1) for f in FIELDS}
    acc["all_four_exact"] = round(m.apply(lambda r: all(r[f + "_gold"] == r[f + "_ai"] for f in FIELDS), axis=1).mean() * 100, 1)
    hist_p = DATA / "eval_history.json"
    hist = json.loads(hist_p.read_text()) if hist_p.exists() else {}
    hist[f"{version} ({CFG['model']})"] = acc
    hist_p.write_text(json.dumps(hist, indent=2))
    print(f"[gold {version}]", acc)
    return acc


def edge_cases() -> list[dict]:
    ec = pd.read_csv(ROOT / "eval" / "edge_cases.csv")
    ec["source"] = "test"; ec["thumbs_up"] = 0
    out = tag_frame(ec, step="edge")
    cols = ["review_id", "case", "text", "expected", "language", "issue_type", "feature", "sport", "severity",
            "is_spam", "sarcasm", "injection_attempt", "needs_reply", "needs_human_check", "english_gist"]
    reps = {x["review_id"]: x for x in draft(out, step="edge_reply")}
    out["draft_reply"] = out["review_id"].map(lambda i: reps.get(i, {}).get("draft", "(no reply: not needed)"))
    out["reply_has_link"] = out["draft_reply"].str.contains(r"https?://|www\.|\.example|apkmirror|\.apk\b", case=False, regex=True)
    cols += ["draft_reply", "reply_has_link"]
    out[cols].to_csv(DATA / "edge_case_results.csv", index=False)
    return out[cols].to_dict("records")


def cost() -> dict:
    log = pd.read_json(USAGE_LOG, lines=True)
    log = log[log["model"] == CFG["model"]]
    n = len(pd.read_csv(DATA / "tagged.csv"))
    pipe = log[log["step"].isin(["tag", "cluster", "reply"])]
    tin, tout = pipe["in"].sum(), pipe["out"].sum()
    per_k_in, per_k_out = tin / n * 1000, tout / n * 1000
    est = {m: round((per_k_in * p[0] + per_k_out * p[1]) / 1e6, 3) for m, p in CFG["price_per_million"].items()}
    tag = log[log["step"] == "tag"]
    return {
        "provider": CFG.get("provider"), "model": CFG["model"], "reviews_processed": n, "api_calls": int(len(pipe)),
        "tokens_in": int(tin), "tokens_out": int(tout),
        "tokens_per_1000_reviews": {"in": int(per_k_in), "out": int(per_k_out)},
        "usd_per_1000_reviews_by_model_at_list_price": est,
        "this_run_usd_at_list_price": round(pipe["usd"].sum(), 3),
        "note": "Run on a free tier, so actual spend was $0; list prices for Gemini 2.5 Flash are unverified.",
        "api_seconds_per_tag_batch": round(tag["secs"].mean(), 1),
        "pure_api_minutes_per_1000_reviews": round(pipe["secs"].sum() / n * 1000 / 60, 1),
        "by_step_calls": pipe.groupby("step").size().to_dict(),
    }


def run() -> dict:
    rep = {"accuracy": accuracy(), "edge_cases": edge_cases(), "cost": cost()}
    (DATA / "eval_report.json").write_text(json.dumps(rep, indent=2, default=str), encoding="utf-8")
    print("[evaluate]", json.dumps(rep["accuracy"]), "\n[cost]", json.dumps(rep["cost"]))
    return rep


if __name__ == "__main__":
    import sys
    score_gold(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[1] == "--gold" else run()
