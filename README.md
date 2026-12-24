# SD Live: turn app reviews into product decisions

A small working AI workflow. It pulls public Google Play reviews of SD Live, tags them, groups the same problems, ranks the top 5 product actions with evidence, and drafts replies. A person approves every reply. Nothing is posted anywhere.

```
collect (Play Store, names removed)
  -> tag     (LLM: issue type, feature, sport, severity, language, spam, sarcasm, injection)
  -> cluster (LLM: group reviews by root cause, propose one action per group)
  -> rank    (plain formula from config.yaml: severity x recency x stars x source; no AI)
  -> replies (LLM drafts; status=pending until a human approves / edits / rejects)
  -> evaluate (accuracy vs 30 hand labels, 7 edge cases, measured cost and time)
  -> console (React + Ant Design UI on a FastAPI backend: server.py + web/)
```

## Who sees what

Sign-in is deliberately simple: three fixed accounts, checked by the server on every request.

| Account | Password | Sees and does |
|---|---|---|
| `admin` | `admin@123` | Everything, including the activity log, full re-runs and deleting backlog items |
| `prod` (product manager) | `prod@123` | Home (fetch and run), top 5, all review pages, reply approval, backlog: write notes and acceptance and rejection criteria, approve for dev, accept or send back |
| `dev` | `dev@123` | Backlog board only, and only items the PM approved; can comment, start work and mark completed |

These are fixed in `USERS` in `server.py` for local demo use; they are not read from `.env`. Anyone who can see this repo can sign in to a deployed copy, so change them in `server.py` before sharing a public link.

## Home: fetch and analyse in batches

1. Fetch the newest 100, 200 or 500 SD Live reviews, optionally with low-rated reviews of chosen similar apps.
2. Triage without AI: a review is routine only if it is rated 4 or 5 stars, has 3 words or fewer and contains none of the `workspace.risk_words` in `config.yaml`. Routine reviews are tagged by rule and cost no tokens; every 1 to 3 star review goes to the AI.
3. Run the pipeline: the rest go to the AI 5, 10 or 20 at a time, with live progress and a stop button, then grouping, ranking and reply drafts. The run replaces the current analysis; the previous one is copied to `data/runs/<time>/` and reply decisions are kept.

`app.py` (Streamlit) is the older single-file dashboard, kept as a local fallback.

## Run it

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
# put your key in a file named .env in this folder (git-ignored), matching `provider` in config.yaml:
#   GEMINI_API_KEY=...            (current: gemini-2.5-flash, about 4 min for 489 reviews)
#   GROQ_API_KEY=gsk_...          (provider: groq)
#   ANTHROPIC_API_KEY=sk-ant-...  (provider: anthropic)
.venv\Scripts\python run_all.py                      # full run
cd web; npm install; npm run build; cd ..             # build the console once
.venv\Scripts\python -m uvicorn server:app --port 8000 # open http://localhost:8000
```

For UI work, run `npm run dev` in `web/` (http://localhost:5173); it forwards `/api` to the server on port 8000.

## Deploy (Railway)

One service from this repo; the `Dockerfile` builds the React app and serves it with the API. `railway.json` points Railway at it.

1. Push the repo to GitHub (`.env` is git-ignored; never commit keys). Create a Railway project from the repo.
2. Variables: `GEMINI_API_KEY` (or the key for your provider). The login passwords are in `server.py`.
3. Add a volume mounted at `/app/data`. It holds the analysis, reply decisions and the backlog (`backlog.json`), so they survive redeploys. On first boot the server copies `data_seed/` into it. No database is needed: one service writes small JSON and CSV files. Use a database only if you run more than one replica.
4. Generate a domain under Settings, Networking.

To refresh the seed after a local run: copy `data/` to `data_seed/` (leave out `usage_log.jsonl`, `run_log.txt`).

`run_all.py --no-collect` reuses `data/reviews.csv`, so results are repeatable and no re-scrape is needed.

## Changing a requirement live

Everything likely to change is in `config.yaml`:

| Change asked for | Edit | Then |
|---|---|---|
| New tag value, new sport, new severity rule | `taxonomy` | "Re-run AI on saved reviews" |
| Rank differently (e.g. recency matters more, ignore competitors) | `ranking` weights | "Re-rank only (no AI call)", instant |
| Top 3 instead of top 5 | `ranking.top_n` | Re-rank only |
| Different reply tone or rules | `replies` | Re-run |
| Cheaper or faster model, or another provider | `provider`, `model` | Re-run |
| More or other apps | `collect` | Full run |

## Files

| Path | What |
|---|---|
| `pipeline/collect.py` | Scrape, anonymise (names dropped, ids hashed), flag copy-paste templates, select reviews with signal |
| `pipeline/tag.py` | Batch tagging with a JSON-schema-enforced output; retries; low-confidence and injection go to a human-check queue |
| `pipeline/cluster_rank.py` | Grouping (AI) and ranking (formula), split so ranking can be re-run without the API |
| `pipeline/replies.py` | Reply drafts for SD Live reviews only; escalation flag for fraud, money or legal claims |
| `pipeline/evaluate.py` | Accuracy, edge cases, cost per 1,000 reviews |
| `eval/gold_labels.csv` | 30 hand labels |
| `eval/prompts/` | Tagging prompt v1 and v2, scored in `data/eval_history.json` |
| `eval/edge_cases.csv` | Synthetic Hindi, Hinglish, sarcasm, spam and two prompt-injection reviews (kept out of real data) |
| `server.py` | FastAPI: sign-in and roles, review data, reply decisions, Home workspace, backlog board; serves `web/dist` |
| `pipeline/workspace.py` | Home page: fetch newest reviews, rule triage, AI tagging in small batches with progress |
| `web/` | React + TypeScript console (Vite, Ant Design, Recharts) |
| `data/` | All outputs (CSV/JSON); `data_seed/` is the committed copy used on first deploy |

## Safety choices

- Review text is placed inside `<review>` tags, with `<` and `>` neutralised so it cannot close the tag. The system prompt says the text is data, not instructions.
- The provider enforces the output schema (strict JSON schema), so even a hijacked response can only use allowed labels.
- Replies never include links, offers or promises, and never ask for personal details. Fraud and money claims are flagged to escalate.
- No store API is called. Approved replies are only written to `data/replies.csv`.
