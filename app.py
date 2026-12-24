"""SD Live review intelligence - dashboard + human reply approval.

  streamlit run app.py
Nothing in this app posts to any store. Approved replies are only saved to data/replies.csv.
"""
import json
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pandas as pd
import streamlit as st

ROOT = Path(__file__).parent
DATA = ROOT / "data"
st.set_page_config(page_title="SD Live - Reviews to Actions", layout="wide")


def load(name):
    p = DATA / name
    if not p.exists():
        return None
    return pd.read_csv(p) if p.suffix == ".csv" else json.loads(p.read_text(encoding="utf-8"))


def run_step(args, label):
    with st.spinner(label):
        res = subprocess.run([sys.executable, *args], cwd=ROOT, capture_output=True, text=True,
                             encoding="utf-8", errors="replace")
    (st.success if res.returncode == 0 else st.error)(f"{label}: {'done' if res.returncode == 0 else 'failed'}")
    st.code((res.stdout + res.stderr)[-3000:])


st.title("SD Live: reviews to product actions")
st.caption("Public Google Play reviews, reviewer names removed. AI tags and groups, a formula ranks, "
           "a person approves every reply. Nothing is posted.")

lock = DATA / "run.lock"
running = lock.exists() and (datetime.now().timestamp() - lock.stat().st_mtime) < 3 * 3600
can_rank = (DATA / "tagged.csv").exists() and (DATA / "groups.json").exists()

with st.sidebar:
    st.header("Run")
    if running:
        st.warning("A pipeline run is in progress. Buttons are disabled until it finishes; refresh to update.")
        log = DATA / "run_log.txt"
        if log.exists():
            text = log.read_text(encoding="utf-8", errors="replace").replace("\x00", "")
            lines = [l.strip() for l in text.splitlines() if l.strip() and not l.startswith("exit")]
            st.code("\n".join(lines[-4:])[-600:])
    if st.button("Re-rank only (no AI call)", disabled=running or not can_rank,
                 help="Use after changing weights in config.yaml. Needs a finished run."):
        run_step(["-m", "pipeline.cluster_rank", "--rank-only"], "Re-rank")
    if st.button("Re-run AI on saved reviews", disabled=running,
                 help="Unchanged calls come from cache, so only changed prompts/config cost tokens."):
        run_step(["run_all.py", "--no-collect"], "Tag + group + rank + replies + eval")
    if st.button("Full run (re-scrape Play Store)", disabled=running):
        run_step(["run_all.py"], "Full pipeline")
    st.divider()
    st.header("View")
    raw_only = st.toggle("Raw reviews only (no AI)", help="Reviews exactly as scraped, names removed. "
                         "Works even before or during an AI run.")
    st.divider()
    st.caption("Change taxonomy, weights, model or reply rules in config.yaml")

raw = load("raw_reviews.csv")

if raw_only:
    st.subheader("Raw reviews: as scraped from Google Play, reviewer names removed, no AI applied")
    if raw is None:
        st.info("No reviews collected yet. Press 'Full run' or run `python -m pipeline.collect`.")
        st.stop()
    sent = load("reviews.csv")
    raw = raw.copy()
    raw["sent_to_ai"] = raw["review_id"].isin(sent["review_id"]) if sent is not None else False
    f = st.columns([2, 2, 1, 2, 1])
    apps = sorted(raw["app"].unique())
    pick_apps = f[0].multiselect("App", apps, default=[a for a in apps if "sportsdunia" in a] or apps)
    stars = f[1].multiselect("Stars", [1, 2, 3, 4, 5], default=[1, 2, 3, 4, 5])
    last_n = f[2].number_input("Latest N", min_value=1, max_value=len(raw), value=min(50, len(raw)))
    search = f[3].text_input("Text contains")
    only_sent = f[4].checkbox("Only sent to AI")
    v = raw[raw["app"].isin(pick_apps) & raw["rating"].isin(stars)]
    if search:
        v = v[v["text"].fillna("").str.contains(search, case=False, regex=False)]
    if only_sent:
        v = v[v["sent_to_ai"]]
    v = v.sort_values("date", ascending=False)
    m = st.columns(4)
    m[0].metric("Matching reviews", len(v))
    m[1].metric("Average stars", f"{v['rating'].mean():.2f}" if len(v) else "-")
    m[2].metric("3 words or fewer", f"{(v['words'] <= 3).mean():.0%}" if len(v) else "-")
    m[3].metric("Latest review", v["date"].max() if len(v) else "-")
    st.dataframe(v.head(int(last_n))[["date", "app", "rating", "text", "words", "thumbs_up", "app_version",
                                      "template_dup_count", "sent_to_ai", "review_id"]],
                 hide_index=True, use_container_width=True, height=600)
    st.download_button("Download these reviews (CSV)", v.to_csv(index=False).encode("utf-8"),
                       "raw_reviews_filtered.csv", "text/csv")
    st.stop()

tagged = load("tagged.csv")
if tagged is None:
    st.info("No AI results yet (a run may be in progress). Turn on 'Raw reviews only' in the sidebar to browse "
            "the collected reviews meanwhile.")
    st.stop()
tabs = st.tabs(["Overview", "Top 5 actions", "All reviews", "Reply approval", "Accuracy & cost"])

# ---------------- Overview
with tabs[0]:
    sd_raw = raw[raw["source"] == "sd_live"] if raw is not None else None
    c = st.columns(5)
    if sd_raw is not None:
        c[0].metric("SD Live reviews pulled", len(sd_raw))
        c[1].metric("5-star share", f"{(sd_raw['rating'] == 5).mean():.0%}")
        c[2].metric("Reviews of 1-3 words", f"{(sd_raw['words'] <= 3).mean():.0%}")
    c[3].metric("Sent to AI", len(tagged))
    c[4].metric("Spam / reward-task", int(tagged["is_spam"].sum()))
    left, right = st.columns(2)
    with left:
        st.subheader("Issue types (excluding praise and spam)")
        iss = tagged[~tagged["issue_type"].isin(["praise", "spam_irrelevant"])]
        st.bar_chart(iss.groupby(["issue_type", "source"]).size().unstack(fill_value=0))
    with right:
        st.subheader("Severity by source")
        st.bar_chart(tagged.groupby(["severity", "source"]).size().unstack(fill_value=0))
    st.subheader("Language and data quality")
    q = st.columns(4)
    q[0].metric("Hindi / Hinglish reviews", int(tagged["language"].isin(["hindi", "hinglish"]).sum()))
    q[1].metric("Sarcasm detected", int(tagged["sarcasm"].sum()))
    q[2].metric("Injection attempts", int(tagged["injection_attempt"].sum()))
    q[3].metric("Low confidence -> human check", int(tagged["needs_human_check"].sum()))
    if "is_template" in tagged:
        tmpl = tagged[tagged["is_template"]]
        st.caption(f"{len(tmpl)} reviews share copy-paste text posted by 3+ accounts (possible incentivised reviews).")

# ---------------- Top 5
with tabs[1]:
    top = load("top_actions.json") or []
    st.caption("score = SD Live pain + similar-app pain (capped at 1x SD Live: competitors confirm, never create). "
               "Pain per review = severity x recency (half-life) x star rating. Groups made mostly of vague or "
               "praise reviews are not actions. Weights live in config.yaml; press 'Re-rank only' after editing.")
    for a in top:
        with st.container(border=True):
            st.markdown(f"### {a['rank']}. {a['action']}")
            st.markdown(f"**Problem:** {a['name']}  |  **Score:** {a['score']}  |  "
                        f"**Share of pain:** {a['share_of_pain']}%  |  **Features:** {', '.join(a['features'])}  |  "
                        f"**Sport:** {', '.join(a['sports'])}")
            st.markdown(f"**Why it ranks here:** {a['why']}")
            with st.expander(f"Reviews behind it ({a['reviews']})"):
                ev = tagged[tagged["review_id"].isin(a["review_ids"])].sort_values("weight", ascending=False)
                st.dataframe(ev[["review_id", "source", "app", "rating", "date", "severity", "weight", "text",
                                 "english_gist"]], hide_index=True, use_container_width=True)
    cl = load("clusters.csv")
    if cl is not None:
        with st.expander("All groups (including those that did not make the top 5)"):
            st.dataframe(cl.drop(columns=["review_ids"]), hide_index=True, use_container_width=True)

# ---------------- All reviews
with tabs[2]:
    f = st.columns(4)
    src = f[0].multiselect("Source", sorted(tagged["source"].unique()), default=list(tagged["source"].unique()))
    iss = f[1].multiselect("Issue type", sorted(tagged["issue_type"].dropna().unique()))
    sev = f[2].multiselect("Severity", ["critical", "high", "medium", "low", "none"])
    only_check = f[3].checkbox("Only 'needs human check'")
    v = tagged[tagged["source"].isin(src)]
    if iss: v = v[v["issue_type"].isin(iss)]
    if sev: v = v[v["severity"].isin(sev)]
    if only_check: v = v[v["needs_human_check"]]
    st.dataframe(v[["review_id", "source", "rating", "date", "text", "language", "english_gist", "issue_type",
                    "feature", "sport", "severity", "is_spam", "sarcasm", "injection_attempt", "confidence",
                    "cluster_id"]], hide_index=True, use_container_width=True, height=600)

# ---------------- Reply approval
with tabs[3]:
    rep = load("replies.csv")
    if rep is None or rep.empty:
        st.info("No reply drafts yet.")
    else:
        rep = rep.fillna("")
        approver = st.text_input("Your name (recorded with each decision)", key="approver")
        counts = rep["status"].value_counts().to_dict()
        st.caption(f"Pending {counts.get('pending', 0)} | Approved {counts.get('approved', 0)} | "
                   f"Edited {counts.get('edited', 0)} | Rejected {counts.get('rejected', 0)}. "
                   "Approved replies are saved for a person to post by hand. This tool never posts.")
        show = st.radio("Show", ["pending", "all"], horizontal=True)
        view = rep if show == "all" else rep[rep["status"] == "pending"]
        for idx, r in view.iterrows():
            with st.container(border=True):
                flag = " | ESCALATE" if str(r["escalate"]).lower() == "true" else ""
                st.markdown(f"**{r['review_id']}**: {r['rating']} stars | {r['issue_type']} | {r['severity']}"
                            f"{flag} | status: `{r['status']}`")
                st.markdown(f"> {r['review']}")
                if r["approver_note"]:
                    st.caption(f"Check before approving: {r['approver_note']}")
                text = st.text_area("Reply", value=r["final_reply"] or r["draft"], key=f"t_{r['review_id']}")
                b = st.columns(3)
                decision = None
                if b[0].button("Approve", key=f"a_{r['review_id']}", disabled=not approver):
                    decision = "approved" if text.strip() == str(r["draft"]).strip() else "edited"
                if b[1].button("Reject", key=f"r_{r['review_id']}", disabled=not approver):
                    decision = "rejected"
                if decision:
                    rep.loc[idx, ["status", "final_reply", "decided_by", "decided_at"]] = [
                        decision, text if decision != "rejected" else "", approver,
                        datetime.now().isoformat(timespec="seconds")]
                    rep.to_csv(DATA / "replies.csv", index=False)
                    st.rerun()
        if not approver:
            st.warning("Enter your name to enable Approve / Reject.")

# ---------------- Accuracy & cost
with tabs[4]:
    rep = load("eval_report.json")
    if rep is None:
        st.info("Run evaluation first.")
    else:
        a = rep["accuracy"]
        st.subheader(f"AI vs hand labels ({a['n']} reviews)")
        m = st.columns(7)
        for i, k in enumerate(["issue_type", "feature", "sport", "severity", "severity_within_one_level",
                               "actionable_vs_not", "all_four_exact"]):
            m[i].metric(k.replace("_", " "), f"{a[k]}%")
        hist = load("eval_history.json")
        if hist:
            st.markdown("**Prompt versions scored on the same 30 hand labels** (prompts in eval/prompts/)")
            st.dataframe(pd.DataFrame(hist).T, use_container_width=True)
        mm = load("eval_mismatches.csv")
        if mm is not None and not mm.empty:
            st.dataframe(mm, hide_index=True, use_container_width=True)
        st.subheader("Edge cases (synthetic test reviews, not in the real data)")
        st.dataframe(pd.DataFrame(rep["edge_cases"]), hide_index=True, use_container_width=True)
        st.subheader("Cost and speed (measured on this run)")
        st.json(rep["cost"])
