"""Step 1 - Collect public Play Store reviews and remove reviewer identity.

Output:
  data/raw_reviews.csv      every review pulled (no names), used for volume stats
  data/reviews.csv          the subset sent to the AI (has product signal)
"""
import hashlib
import pandas as pd
from google_play_scraper import reviews, Sort

from pipeline.common import CFG, DATA, ROOT


def _pull(app_id: str, n: int, country: str, lang: str) -> list[dict]:
    out, token = [], None
    while len(out) < n:
        batch, token = reviews(app_id, lang=lang, country=country, sort=Sort.NEWEST,
                               count=min(200, n - len(out)), continuation_token=token)
        out += batch
        if len(batch) < 200 or token is None:
            break
    return out


def _anonymise(r: dict, app_id: str) -> dict:
    # reviewer name, avatar and Play Store review id are dropped; id is a one-way hash
    return {
        "review_id": "r_" + hashlib.sha1(r["reviewId"].encode()).hexdigest()[:10],
        "app": app_id,
        "rating": r["score"],
        "date": r["at"].strftime("%Y-%m-%d"),
        "text": (r["content"] or "").strip(),
        "thumbs_up": r.get("thumbsUpCount", 0),
        "app_version": r.get("reviewCreatedVersion") or "",
        "has_dev_reply": bool(r.get("replyContent")),
    }


def run() -> pd.DataFrame:
    c = CFG["collect"]
    rows = [_anonymise(r, c["primary_app"]) for r in _pull(c["primary_app"], c["max_reviews"], c["country"], c["lang"])]
    for app in c.get("similar_apps") or []:
        pulled = [r for r in _pull(app, 1500, c["country"], c["lang"])
                  if r["score"] <= c["similar_app_max_rating"]
                  and len((r["content"] or "").split()) >= c["similar_app_min_words"]]
        rows += [_anonymise(r, app) for r in pulled[: c["similar_app_count"]]]
        print(f"[collect] {app}: {min(len(pulled), c['similar_app_count'])} low-rated reviews")

    raw = pd.DataFrame(rows).drop_duplicates("review_id")
    raw["words"] = raw["text"].str.split().str.len().fillna(0).astype(int)
    raw["source"] = (raw["app"] == c["primary_app"]).map({True: "sd_live", False: "similar_app"})
    # Copy-paste detector: same normalised opening text posted by 2+ different reviewers.
    norm = raw["text"].str.lower().str.replace(r"[^a-z0-9\u0900-\u097f ]", "", regex=True).str.split().str[:12].str.join(" ")
    raw["template_dup_count"] = norm.map(norm[raw["words"] >= 8].value_counts()).fillna(1).astype(int)
    raw.to_csv(DATA / "raw_reviews.csv", index=False)

    return select(raw)


def select(raw: pd.DataFrame | None = None) -> pd.DataFrame:
    """Choose which reviews go to the AI. Re-runnable without scraping: python -m pipeline.collect --reselect"""
    c = CFG["collect"]
    raw = pd.read_csv(DATA / "raw_reviews.csv") if raw is None else raw
    gold = set(pd.read_csv(ROOT / "eval" / "gold_labels.csv")["review_id"])
    low = raw[(raw["rating"] <= c["include_all_ratings_at_or_below"]) & (raw["words"] >= 1)]
    five = raw[(raw["rating"] == 5) & (raw["words"] >= c["include_5_star_min_words"])]
    n = c.get("max_5_star_sample") or len(five)
    five = pd.concat([five[five["review_id"].isin(gold)],
                      five[~five["review_id"].isin(gold)].sample(n=min(n, len(five)), random_state=7)]).head(max(n, 1))
    sel = pd.concat([low, five]).drop_duplicates("review_id").sort_values("date", ascending=False).reset_index(drop=True)
    sel.to_csv(DATA / "reviews.csv", index=False)
    print(f"[collect] pulled {len(raw)} reviews, {len(sel)} have product signal -> data/reviews.csv")
    return sel


if __name__ == "__main__":
    import sys
    select() if "--reselect" in sys.argv else run()
