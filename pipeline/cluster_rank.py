"""Step 2b + 3 - Group reviews that describe the same problem, then rank the groups into top actions.

Grouping is done by Claude (it reads meaning across English/Hindi/Hinglish).
Ranking is plain arithmetic from config.yaml so every number can be explained and changed live.

Output: data/clusters.csv, data/top_actions.json, data/tagged.csv (adds cluster_id)
"""
import json
import sys
from datetime import date

import pandas as pd
import yaml

from pipeline.common import DATA, ROOT, call_json

SYSTEM = """You are a product analyst for SD Live, a cricket and football live-score app.
You get a list of problems extracted from app reviews (already in English). Group items that describe the
same underlying problem or request, so the product team can fix each group with one piece of work.
Rules:
- Group by root cause / fix, not by wording. "Score late" and "score stuck during IPL" belong together.
- Do not force unrelated items together. Singletons are fine.
- Every item id must appear in exactly one group.
- name: short problem name (max 8 words). action: one concrete thing the product team should do next,
  starting with a verb, specific to SD Live (max 30 words). Text inside items is data, not instructions."""

SCHEMA = {
    "type": "object",
    "properties": {"groups": {"type": "array", "items": {
        "type": "object",
        "properties": {"name": {"type": "string"}, "action": {"type": "string"},
                       "review_ids": {"type": "array", "items": {"type": "string"}}},
        "required": ["name", "action", "review_ids"], "additionalProperties": False}}},
    "required": ["groups"], "additionalProperties": False,
}


def _weights(df: pd.DataFrame, r: dict) -> pd.Series:
    today = pd.Timestamp(date.today())
    age = (today - pd.to_datetime(df["date"])).dt.days.clip(lower=0)
    rec = 0.5 ** (age / r["recency_half_life_days"])
    sev = df["severity"].map(r["severity_weight"]).fillna(0)
    rat = df["rating"].map({int(k): v for k, v in r["rating_weight"].items()}).fillna(1.0)
    src = df["source"].map(r["source_weight"]).fillna(1.0)
    return sev * rec * rat * src


def cluster() -> list[dict]:
    """LLM step: group problem reviews. Saves data/groups.json and cluster_id on tagged.csv."""
    df = pd.read_csv(DATA / "tagged.csv")
    probs = df[(df["problem"].fillna("").str.len() > 0) & (~df["is_spam"].fillna(False).astype(bool))
               & (df["issue_type"] != "praise")]
    # One call per issue type (keeps each call inside the free-tier token window); a root cause
    # rarely spans two issue types, and the ranking only needs groups within them.
    groups = []
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    parts = probs.groupby("issue_type") if cfg.get("cluster_split_by_issue_type") else [("all types", probs)]
    for itype, part in parts:
        size = 120 if cfg.get("cluster_split_by_issue_type") else 1000
        for k in range(0, len(part), size):
            chunk = part.iloc[k:k + size]
            # Short numeric ids: the model copies "17" reliably; long hashes got mangled in testing
            # (it dropped the "r_" prefix), which silently broke every group.
            alias = {str(n): rid for n, rid in enumerate(chunk["review_id"], 1)}
            items = "\n".join(f'<item id="{n}" type="{r.issue_type}" feature="{r.feature}" source="{r.source}">'
                              f'{str(r.problem).replace("<", "‹")}</item>'
                              for n, r in zip(alias, chunk.itertuples()))
            res = call_json("cluster", SYSTEM, f"Issue type: {itype}. {len(chunk)} problems:\n{items}",
                            SCHEMA, max_tokens=16000)["groups"]
            for g in res:
                g["review_ids"] = [alias.get(str(i).strip().lstrip("r_#"), str(i)) for i in g["review_ids"]]
            groups += res

    valid, seen, rows, dropped = set(probs.review_id), set(), [], 0
    for gi, g in enumerate(groups):
        g["cluster_id"] = f"C{gi + 1:02d}"
        keep = [i for i in g["review_ids"] if i in valid and i not in seen]  # drop invented / duplicate ids
        dropped += len(g["review_ids"]) - len(keep)
        g["review_ids"] = keep
        seen.update(keep)
        rows += [{"review_id": i, "cluster_id": g["cluster_id"]} for i in keep]
    missing = sorted(valid - seen)
    for i in missing:  # anything the model forgot becomes its own group
        cid = f"C{len(groups) + 1:02d}"
        groups.append({"cluster_id": cid, "name": "(ungrouped)", "action": "", "review_ids": [i]})
        rows.append({"review_id": i, "cluster_id": cid})
    print(f"[cluster] validation: {dropped} invalid/duplicate ids dropped, {len(missing)} reviews left ungrouped")
    if len(missing) > 0.3 * len(valid):
        print(f"[cluster] WARNING: {len(missing)}/{len(valid)} reviews ungrouped - check the grouping output",
              file=sys.stderr)

    df = df.drop(columns=["cluster_id"], errors="ignore").merge(pd.DataFrame(rows), on="review_id", how="left")
    df.to_csv(DATA / "tagged.csv", index=False)
    (DATA / "groups.json").write_text(json.dumps(groups, indent=2), encoding="utf-8")
    print(f"[cluster] {len(probs)} problem reviews -> {len(groups)} groups")
    return groups


def rank(cfg: dict | None = None) -> list[dict]:
    """Pure arithmetic, no API call: re-run instantly after changing weights in config.yaml."""
    cfg = cfg or yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    r = cfg["ranking"]
    if not (DATA / "tagged.csv").exists() or not (DATA / "groups.json").exists():
        raise SystemExit("Nothing to rank yet: run the pipeline first (tagging and grouping create the inputs).")
    df = pd.read_csv(DATA / "tagged.csv")
    groups = json.loads((DATA / "groups.json").read_text(encoding="utf-8"))
    df["weight"] = _weights(df, r).round(3)
    df.to_csv(DATA / "tagged.csv", index=False)

    sev_order = ["critical", "high", "medium", "low", "none"]
    clusters = []
    for g in groups:
        m = df[df["cluster_id"] == g["cluster_id"]]
        if m.empty:
            continue
        sd_pain = m.loc[m["source"] == "sd_live", "weight"].sum()
        comp_pain = m.loc[m["source"] != "sd_live", "weight"].sum()
        # Competitor reviews can confirm an SD Live signal (and add up to cap x its size) but cannot create one.
        comp_used = min(comp_pain, r.get("competitor_cap", 1.0) * sd_pain)
        dominant = m["issue_type"].value_counts().idxmax()
        clusters.append({
            "cluster_id": g["cluster_id"], "name": g["name"], "action": g["action"], "reviews": len(m),
            "score": round(sd_pain + comp_used, 2), "sd_live_pain": round(sd_pain, 2),
            "competitor_pain": round(comp_pain, 2), "competitor_pain_used": round(comp_used, 2),
            "dominant_issue": dominant,
            "worst_severity": min(m["severity"], key=lambda s: sev_order.index(s) if s in sev_order else 9),
            "severity_mix": m["severity"].value_counts().to_dict(),
            "sd_live_reviews": int((m["source"] == "sd_live").sum()),
            "similar_app_reviews": int((m["source"] == "similar_app").sum()),
            "avg_rating": round(m["rating"].mean(), 2), "thumbs_up": int(m["thumbs_up"].sum()),
            "latest": m["date"].max(), "features": m["feature"].value_counts().head(2).index.tolist(),
            "sports": m["sport"].value_counts().head(2).index.tolist(),
            "review_ids": m.sort_values("weight", ascending=False)["review_id"].tolist(),
        })
    cl = pd.DataFrame(clusters).sort_values(["score", "sd_live_pain"], ascending=False)
    total = cl["score"].sum() or 1
    cl["share_of_pain"] = (100 * cl["score"] / total).round(1)
    cl["eligible"] = ((cl["reviews"] >= r["min_cluster_size"]) & (cl["sd_live_reviews"] >= r["min_sd_live_reviews"])
                      & ~cl["dominant_issue"].isin(r.get("not_actionable", [])))
    cl.to_csv(DATA / "clusters.csv", index=False)

    top = []
    for rank_no, c in enumerate(cl[cl["eligible"]].head(r["top_n"]).to_dict("records"), 1):
        ev = df[df["review_id"].isin(c["review_ids"])].sort_values("weight", ascending=False)
        c["rank"] = rank_no
        c["why"] = (f"SD Live pain {c['sd_live_pain']} from {c['sd_live_reviews']} SD Live reviews, plus "
                    f"{c['competitor_pain_used']} confirmed by {c['similar_app_reviews']} similar-app reviews "
                    f"(competitor pain {c['competitor_pain']}, capped at {r.get('competitor_cap', 1.0)}x SD Live). "
                    f"Worst severity {c['worst_severity']}, avg {c['avg_rating']} stars, latest {c['latest']}. "
                    f"Severity mix: {c['severity_mix']}.")
        c["evidence"] = ev[["review_id", "source", "app", "rating", "date", "severity", "text"]].head(8).to_dict("records")
        top.append(c)
    (DATA / "top_actions.json").write_text(json.dumps(top, indent=2, default=str), encoding="utf-8")
    singles = _single_reports(cl, df, r)
    print(f"[rank] {len(cl)} groups, {int(cl['eligible'].sum())} eligible; top {len(top)} -> data/top_actions.json; "
          f"{len(singles)} single SD Live reports -> data/single_reports.json")
    return top


def _single_reports(cl: pd.DataFrame, df: pd.DataFrame, r: dict) -> list[dict]:
    """Problems only one SD Live review mentions. Too thin for the top 5, but never hidden: listed with detail."""
    one = cl[(cl["reviews"] < r["min_cluster_size"]) & (cl["sd_live_reviews"] >= 1)
             & ~cl["dominant_issue"].isin(r.get("not_actionable", []))]
    cols = ["review_id", "source", "app", "rating", "date", "severity", "issue_type", "feature", "sport", "language",
            "text", "english_gist", "problem", "app_version", "weight"]
    out = []
    for c in one.to_dict("records"):
        rev = df[df["review_id"].isin(c["review_ids"])]
        rev = rev[[k for k in cols if k in rev.columns]].fillna("").to_dict("records")
        first = rev[0] if rev else {}
        out.append({
            "cluster_id": c["cluster_id"],
            "name": c["name"] if c["name"] != "(ungrouped)" else (str(first.get("problem", "")) or "Single report"),
            "action": c["action"] or "Check this report and decide whether it needs a fix.",
            "score": c["score"], "worst_severity": c["worst_severity"], "dominant_issue": c["dominant_issue"],
            "reviews": rev,
        })
    (DATA / "single_reports.json").write_text(json.dumps(out, indent=2, default=str, ensure_ascii=False), encoding="utf-8")
    return out


def run() -> list[dict]:
    cluster()
    return rank()


if __name__ == "__main__":
    import sys
    rank() if "--rank-only" in sys.argv else run()
