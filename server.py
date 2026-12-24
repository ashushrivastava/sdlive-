"""API for the review console. Serves the React build from web/dist and wraps the Python pipeline.

  local:    .venv\\Scripts\\python -m uvicorn server:app --port 8000
  railway:  uvicorn server:app --host 0.0.0.0 --port $PORT

Login is deliberately simple: three fixed accounts (admin, prod, dev), checked on every request from the
X-User and X-Password headers. Passwords can be changed with ADMIN_PASSWORD, PROD_PASSWORD, DEV_PASSWORD.
  admin: everything.  prod (product manager): reviews, analysis, replies, backlog.  dev: approved backlog only.
Nothing in this API posts to any store: approved replies are only saved to data/replies.csv.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import pandas as pd
import yaml
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"  # same folder the pipeline writes to; mount the Railway volume here
SEED = ROOT / "data_seed"
DIST = ROOT / "web" / "dist"
LOCK = DATA / "run.lock"
LOG = DATA / "run_log.txt"
RANK_LOG = DATA / "rank_log.txt"
USERS = {  # username -> (password, role)
    "admin": (os.environ.get("ADMIN_PASSWORD", "admin@123"), "admin"),
    "prod": (os.environ.get("PROD_PASSWORD", "prod@123"), "pm"),
    "dev": (os.environ.get("DEV_PASSWORD", "dev@123"), "dev"),
}
ROLE_LABEL = {"admin": "Admin", "pm": "Product manager", "dev": "Developer"}
WS = DATA / "workspace"
BACKLOG = DATA / "backlog.json"
_write_lock = threading.Lock()

DATA.mkdir(parents=True, exist_ok=True)
# First boot on an empty volume: copy the committed results so the console is never blank.
if SEED.exists() and not (DATA / "tagged.csv").exists():
    for f in SEED.rglob("*"):
        if f.is_file():
            dest = DATA / f.relative_to(SEED)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, dest)

app = FastAPI(title="SD Live review console", docs_url="/api/docs", openapi_url="/api/openapi.json")


# ---------- helpers
def _csv(name: str) -> pd.DataFrame | None:
    p = DATA / name
    try:
        return pd.read_csv(p) if p.exists() else None
    except pd.errors.EmptyDataError:  # a step that produced no rows
        return None


def _json(name: str):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def _records(df: pd.DataFrame | None, cols: list[str] | None = None) -> list[dict]:
    if df is None:
        return []
    if cols:
        df = df[[c for c in cols if c in df.columns]]
    return json.loads(df.to_json(orient="records", force_ascii=False))


def _cfg() -> dict:
    return yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))


def _running() -> bool:
    return LOCK.exists() and time.time() - LOCK.stat().st_mtime < 3 * 3600


def _who(user: str | None, password: str | None) -> dict:
    acct = USERS.get((user or "").strip().lower())
    if not acct or password != acct[0]:
        raise HTTPException(401, "Sign in again: wrong username or password.")
    return {"user": user.strip().lower(), "role": acct[1]}


def need(*roles):
    """FastAPI dependency: the caller must be signed in with one of these roles."""
    def dep(x_user: str | None = Header(default=None), x_password: str | None = Header(default=None)):
        who = _who(x_user, x_password)
        if who["role"] not in roles:
            raise HTTPException(403, f"{ROLE_LABEL[who['role']]} accounts can't do this.")
        return who
    return dep


ANY, STAFF, ADMIN = ("admin", "pm", "dev"), ("admin", "pm"), ("admin",)


def _counts(df, a, b):
    return {str(k): {str(kk): int(vv) for kk, vv in v.items()} for k, v in
            df.groupby([a, b]).size().unstack(fill_value=0).to_dict(orient="index").items()}


# ---------- read endpoints
@app.get("/api/meta", dependencies=[Depends(need(*ANY))])
def meta():
    cfg = _cfg()
    raw, tagged = _csv("raw_reviews.csv"), _csv("tagged.csv")
    last = (DATA / "tagged.csv").stat().st_mtime if (DATA / "tagged.csv").exists() else None
    return {
        "provider": cfg.get("provider"), "model": cfg.get("model"),
        "primary_app": cfg["collect"]["primary_app"], "similar_apps": cfg["collect"].get("similar_apps", []),
        "latest_review": raw.loc[raw["source"] == "sd_live", "date"].max() if raw is not None else None,
        "reviews_pulled": int(len(raw)) if raw is not None else 0,
        "reviews_analysed": int(len(tagged)) if tagged is not None else 0,
        "last_analysis": datetime.fromtimestamp(last).isoformat(timespec="minutes") if last else None,
        "running": _running(),
        "ranking": cfg["ranking"],
    }


@app.get("/api/overview", dependencies=[Depends(need(*STAFF))])
def overview():
    raw, t = _csv("raw_reviews.csv"), _csv("tagged.csv")
    if t is None:
        return {"ready": False}
    sd = raw[raw["source"] == "sd_live"] if raw is not None else None
    actionable = t[~t["issue_type"].isin(["praise", "spam_irrelevant"])]
    return {
        "ready": True,
        "sd_live": {
            "pulled": int(len(sd)), "five_star_share": round(float((sd["rating"] == 5).mean()), 3),
            "short_share": round(float((sd["words"] <= 3).mean()), 3),
            "template_reviews": int((sd["template_dup_count"] >= 3).sum()),
            "rating_mix": {str(k): int(v) for k, v in sd["rating"].value_counts().sort_index().items()},
            "first": sd["date"].min(), "last": sd["date"].max(),
        } if sd is not None else None,
        "analysed": int(len(t)), "by_source": {k: int(v) for k, v in t["source"].value_counts().items()},
        "sd_live_specific_problems": int(((t["source"] == "sd_live") &
                                          ~t["issue_type"].isin(["praise", "spam_irrelevant", "other"])).sum()),
        "issue_by_source": _counts(actionable, "issue_type", "source"),
        "severity_by_source": _counts(t, "severity", "source"),
        "language": {k: int(v) for k, v in t["language"].value_counts().items()},
        "flags": {"spam": int(t["is_spam"].sum()), "sarcasm": int(t["sarcasm"].sum()),
                  "injection": int(t["injection_attempt"].sum()), "human_check": int(t["needs_human_check"].sum())},
    }


@app.get("/api/actions", dependencies=[Depends(need(*STAFF))])
def actions():
    top = _json("top_actions.json") or []
    cl = _csv("clusters.csv")
    t = _csv("tagged.csv")
    ids = {i for a in top for i in a["review_ids"]}
    ev = _records(t[t["review_id"].isin(ids)], ["review_id", "source", "app", "rating", "date", "severity",
                                                 "issue_type", "text", "english_gist", "weight"]) if t is not None else []
    groups = []
    if cl is not None:
        groups = _records(cl.drop(columns=["review_ids"], errors="ignore"))
    return {"top": top, "evidence": ev, "groups": groups, "ranking": _cfg()["ranking"],
            "singles": _json("single_reports.json") or []}


@app.get("/api/reviews", dependencies=[Depends(need(*STAFF))])
def reviews():
    return _records(_csv("tagged.csv"), [
        "review_id", "source", "app", "rating", "date", "text", "language", "english_gist", "issue_type",
        "feature", "sport", "severity", "is_spam", "sarcasm", "injection_attempt", "confidence",
        "needs_human_check", "problem", "cluster_id", "weight"])


@app.get("/api/raw-reviews", dependencies=[Depends(need(*STAFF))])
def raw_reviews():
    raw, sent = _csv("raw_reviews.csv"), _csv("reviews.csv")
    if raw is None:
        return []
    raw["sent_to_ai"] = raw["review_id"].isin(sent["review_id"]) if sent is not None else False
    return _records(raw.sort_values("date", ascending=False), [
        "review_id", "app", "source", "rating", "date", "text", "words", "thumbs_up", "app_version",
        "template_dup_count", "sent_to_ai"])


@app.get("/api/replies", dependencies=[Depends(need(*STAFF))])
def replies():
    df = _csv("replies.csv")
    return _records(df.fillna("") if df is not None else None)


@app.get("/api/quality", dependencies=[Depends(need(*STAFF))])
def quality():
    return {"report": _json("eval_report.json"), "history": _json("eval_history.json") or {},
            "mismatches": _records(_csv("eval_mismatches.csv")),
            "edge_cases": _records(_csv("edge_case_results.csv"))}


@app.get("/api/run/status", dependencies=[Depends(need(*STAFF))])
def run_status():
    """The log of whichever run happened last: Home, Re-rank, or Re-run AI / full run."""
    def lines(path):
        text = path.read_text(encoding="utf-8", errors="replace").replace("\x00", "")
        return [l.rstrip() for l in text.splitlines() if l.strip()]

    found = []
    if LOG.exists():
        found.append((LOG.stat().st_mtime, "Re-run AI or full run", lines(LOG)))
    if RANK_LOG.exists():
        found.append((RANK_LOG.stat().st_mtime, "Re-rank", lines(RANK_LOG)))
    prog = WS / "progress.json"
    if prog.exists():
        p = json.loads(prog.read_text(encoding="utf-8"))
        found.append((prog.stat().st_mtime, "Home run",
                      p.get("log", []) + ([f"Note: {p['message']}"] if p.get("message") else [])))
    if not found:
        return {"running": _running(), "log": [], "source": None, "at": None}
    at, source, log = max(found, key=lambda f: f[0])
    return {"running": _running(), "log": log[-25:], "source": source,
            "at": datetime.fromtimestamp(at).isoformat(sep=" ", timespec="minutes")}


# ---------- write endpoints
class Decision(BaseModel):
    decision: str            # approve | reject
    text: str = ""
    approver: str


@app.post("/api/replies/{review_id}")
def decide(review_id: str, d: Decision, who: dict = Depends(need(*STAFF))):
    if d.decision not in ("approve", "reject"):
        raise HTTPException(400, "decision must be approve or reject")
    d.approver = d.approver.strip() or who["user"]
    with _write_lock:
        df = _csv("replies.csv")
        if df is None or review_id not in set(df["review_id"]):
            raise HTTPException(404, "No draft for this review.")
        df = df.fillna("")
        i = df.index[df["review_id"] == review_id][0]
        if d.decision == "reject":
            status, final = "rejected", ""
        else:
            final = d.text.strip() or str(df.at[i, "draft"])
            status = "approved" if final == str(df.at[i, "draft"]).strip() else "edited"
        df.loc[i, ["status", "final_reply", "decided_by", "decided_at"]] = [
            status, final, d.approver.strip(), datetime.now().isoformat(timespec="seconds")]
        df.to_csv(DATA / "replies.csv", index=False)
    return _records(df.loc[[i]])[0]


@app.post("/api/rank")
def rerank(who: dict = Depends(need(*STAFF))):
    if _running():
        raise HTTPException(409, "A run is in progress. Re-rank when it finishes.")
    res = subprocess.run([sys.executable, "-m", "pipeline.cluster_rank", "--rank-only"], cwd=ROOT,
                         capture_output=True, text=True, encoding="utf-8", errors="replace",
                         env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    RANK_LOG.write_text(res.stdout + res.stderr, encoding="utf-8")
    if res.returncode != 0:
        raise HTTPException(500, (res.stdout + res.stderr)[-600:])
    return {"ok": True, "log": res.stdout[-600:]}


class RunRequest(BaseModel):
    mode: str = "rerun"      # rerun (saved reviews) | full (re-scrape)


@app.post("/api/run")
def run(r: RunRequest, who: dict = Depends(need(*ADMIN))):
    if _running():
        raise HTTPException(409, "A run is already in progress.")
    args = [sys.executable, "run_all.py"] + (["--no-collect"] if r.mode != "full" else [])
    log = LOG.open("w", encoding="utf-8")
    subprocess.Popen(args, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT,
                     env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})
    time.sleep(1)
    return {"ok": True, "started": datetime.now().isoformat(timespec="seconds")}


@app.get("/api/config", dependencies=[Depends(need(*STAFF))])
def config():
    return _cfg()


# ---------- login
class Login(BaseModel):
    user: str
    password: str


@app.post("/api/login")
def login(b: Login):
    who = _who(b.user, b.password)
    return {**who, "label": ROLE_LABEL[who["role"]]}


# ---------- home workspace: fetch newest reviews, triage, analyse in batches
class Fetch(BaseModel):
    sd: int = 100
    apps: list[str] = []
    per_app: int = 25


@app.get("/api/workspace", dependencies=[Depends(need(*STAFF))])
def workspace():
    cfg = _cfg()
    raw = pd.read_csv(WS / "raw.csv") if (WS / "raw.csv").exists() else None
    if raw is not None:  # always show the current rules from config.yaml, not the ones at fetch time
        from pipeline.workspace import triage
        raw = triage(raw)
    res = pd.read_csv(WS / "results.csv") if (WS / "results.csv").exists() else None
    prog = json.loads((WS / "progress.json").read_text(encoding="utf-8")) if (WS / "progress.json").exists() else None
    if prog and prog.get("status") == "running" and not _running():
        prog.update(status="failed", step="Interrupted", message="The run stopped unexpectedly (server restart?).")
    fetched = json.loads((WS / "fetch.json").read_text(encoding="utf-8")) if (WS / "fetch.json").exists() else None
    return {
        "options": cfg.get("workspace", {}), "similar_apps": cfg["collect"].get("similar_apps", []),
        "fetched": fetched, "progress": prog, "running": _running(),
        "raw": _records(raw, ["review_id", "app", "source", "rating", "date", "text", "words", "triage",
                              "triage_reason", "template_dup_count"]),
        "results": _records(res, ["review_id", "source", "app", "rating", "date", "text", "english_gist", "language",
                                  "issue_type", "feature", "sport", "severity", "needs_reply", "is_spam", "sarcasm",
                                  "injection_attempt", "needs_human_check", "problem", "tagged_by"]),
    }


@app.post("/api/workspace/fetch", dependencies=[Depends(need(*STAFF))])
def workspace_fetch(f: Fetch):
    if _running():
        raise HTTPException(409, "A run is in progress. Fetch again when it finishes.")
    if not 1 <= f.sd <= 1000 or not 0 <= f.per_app <= 100:
        raise HTTPException(400, "Fetch 1 to 1,000 SD Live reviews and up to 100 per similar app.")
    known = set(_cfg()["collect"].get("similar_apps", []))
    if any(a not in known for a in f.apps):
        raise HTTPException(400, "Only the similar apps listed in config.yaml can be fetched.")
    res = subprocess.run([sys.executable, "-m", "pipeline.workspace", "fetch", "--sd", str(f.sd),
                          "--apps", ",".join(f.apps), "--per-app", str(f.per_app)], cwd=ROOT,
                         capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
                         env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    if res.returncode != 0:
        raise HTTPException(502, "Fetching from the Play Store failed: " + (res.stderr or res.stdout)[-400:])
    return workspace()


class WsRun(BaseModel):
    batch: int = 10


@app.post("/api/workspace/run", dependencies=[Depends(need(*STAFF))])
def workspace_run(r: WsRun):
    if _running():
        raise HTTPException(409, "A run is already in progress.")
    if not (WS / "raw.csv").exists():
        raise HTTPException(400, "Fetch reviews first.")
    if not 1 <= r.batch <= 50:
        raise HTTPException(400, "Batch size must be 1 to 50.")
    (WS / "stop").unlink(missing_ok=True)
    (WS / "progress.json").write_text(json.dumps({"status": "running", "step": "Starting", "log": [],
                                                  "analysed": 0, "to_analyse": 0}), encoding="utf-8")
    LOCK.write_text(str(time.time()))  # the child rewrites it; set now so a double click is refused
    log = (WS / "run_log.txt").open("w", encoding="utf-8")
    subprocess.Popen([sys.executable, "-m", "pipeline.workspace", "run", "--batch", str(r.batch)], cwd=ROOT,
                     stdout=log, stderr=subprocess.STDOUT,
                     env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})
    return {"ok": True}


@app.post("/api/workspace/stop", dependencies=[Depends(need(*STAFF))])
def workspace_stop():
    if _running():
        (WS / "stop").write_text("1")
    return {"ok": True}


# ---------- backlog board: PM approves problems for dev, dev marks them done, PM accepts or sends back
STATUSES = ["draft", "approved", "in_progress", "done", "accepted", "rejected"]
DEV_VISIBLE = {"approved", "in_progress", "done", "accepted"}
MOVES = {  # role -> allowed (from, to)
    "dev": {("approved", "in_progress"), ("in_progress", "done"), ("in_progress", "approved"), ("done", "in_progress")},
    "pm": {(a, b) for a in STATUSES for b in STATUSES if a != b},
}
MOVES["admin"] = MOVES["pm"]


def _load_backlog() -> list[dict]:
    return json.loads(BACKLOG.read_text(encoding="utf-8")) if BACKLOG.exists() else []


def _save_backlog(items: list[dict]):
    tmp = BACKLOG.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(BACKLOG)


def _now():
    return datetime.now().isoformat(timespec="seconds")


@app.get("/api/backlog")
def backlog_list(who: dict = Depends(need(*ANY))):
    items = _load_backlog()
    if who["role"] == "dev":
        items = [i for i in items if i["status"] in DEV_VISIBLE]
    return {"items": items, "role": who["role"], "statuses": STATUSES}


class Item(BaseModel):
    title: str
    problem: str = ""
    cluster_id: str = ""
    severity: str = ""
    score: float = 0
    review_ids: list[str] = []
    priority: str = "P2"
    pm_notes: str = ""
    acceptance_criteria: str = ""
    rejection_criteria: str = ""
    status: str = "draft"


@app.post("/api/backlog")
def backlog_create(b: Item, who: dict = Depends(need(*STAFF))):
    if not b.title.strip():
        raise HTTPException(400, "Give the item a title.")
    if b.status not in STATUSES:
        raise HTTPException(400, "Unknown status.")
    t = _csv("tagged.csv")
    ev = _records(t[t["review_id"].isin(b.review_ids)], ["review_id", "source", "app", "rating", "date", "severity",
                                                          "text", "english_gist"]) if t is not None else []
    with _write_lock:
        items = _load_backlog()
        if b.cluster_id and any(i["cluster_id"] == b.cluster_id and i["status"] != "rejected" for i in items):
            raise HTTPException(409, "This problem is already on the backlog.")
        n = max([int(i["id"].split("-")[1]) for i in items] or [0]) + 1
        item = {**b.model_dump(), "id": f"SD-{n}", "evidence": ev, "created_by": who["user"], "created_at": _now(),
                "updated_at": _now(), "comments": [],
                "history": [{"at": _now(), "by": who["user"], "what": f"Created as {b.status}"}]}
        items.append(item)
        _save_backlog(items)
    return item


class Patch(BaseModel):
    status: str | None = None
    title: str | None = None
    problem: str | None = None
    priority: str | None = None
    pm_notes: str | None = None
    acceptance_criteria: str | None = None
    rejection_criteria: str | None = None
    comment: str | None = None


@app.patch("/api/backlog/{item_id}")
def backlog_update(item_id: str, p: Patch, who: dict = Depends(need(*ANY))):
    role = who["role"]
    with _write_lock:
        items = _load_backlog()
        item = next((i for i in items if i["id"] == item_id), None)
        if not item or (role == "dev" and item["status"] not in DEV_VISIBLE):
            raise HTTPException(404, "No such backlog item.")
        edits = {k: v for k, v in p.model_dump().items() if v is not None and k not in ("status", "comment")}
        if edits and role == "dev":
            raise HTTPException(403, "Only the product manager or admin can edit the item. Add a comment instead.")
        for k, v in edits.items():
            if item.get(k) != v:
                item[k] = v
                item["history"].append({"at": _now(), "by": who["user"], "what": f"Edited {k.replace('_', ' ')}"})
        if p.status and p.status != item["status"]:
            if p.status not in STATUSES or (item["status"], p.status) not in MOVES[role]:
                raise HTTPException(403, f"{ROLE_LABEL[role]} can't move an item from "
                                         f"{item['status'].replace('_', ' ')} to {p.status.replace('_', ' ')}.")
            item["history"].append({"at": _now(), "by": who["user"],
                                    "what": f"Moved from {item['status'].replace('_', ' ')} to {p.status.replace('_', ' ')}"})
            item["status"] = p.status
        if p.comment and p.comment.strip():
            item["comments"].append({"at": _now(), "by": who["user"], "role": role, "text": p.comment.strip()})
        item["updated_at"] = _now()
        _save_backlog(items)
    return item


@app.delete("/api/backlog/{item_id}", dependencies=[Depends(need(*ADMIN))])
def backlog_delete(item_id: str):
    with _write_lock:
        items = _load_backlog()
        if not any(i["id"] == item_id for i in items):
            raise HTTPException(404, "No such backlog item.")
        _save_backlog([i for i in items if i["id"] != item_id])
    return {"ok": True}


# ---------- frontend
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        return FileResponse(f if path and f.is_file() else DIST / "index.html")
