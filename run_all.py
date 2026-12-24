"""Run the whole workflow: collect -> tag -> group + rank -> draft replies -> evaluate.

  python run_all.py              full run (re-scrapes the Play Store)
  python run_all.py --no-collect reuse data/reviews.csv (use this for live demos / requirement changes)
"""
import sys
import time

from pipeline import cluster_rank, collect, evaluate, replies, tag
from pipeline.common import DATA

LOCK = DATA / "run.lock"

if __name__ == "__main__":
    if LOCK.exists() and time.time() - LOCK.stat().st_mtime < 3 * 3600:
        raise SystemExit(f"A run is already in progress (started {time.ctime(LOCK.stat().st_mtime)}). "
                         f"Wait for it, or delete {LOCK} if it crashed.")
    LOCK.write_text(str(time.time()))
    t0 = time.time()
    try:
        if "--no-collect" not in sys.argv:
            collect.run()
        tag.run()
        cluster_rank.run()
        replies.run()
        evaluate.run()
        print(f"\nDone in {time.time() - t0:.0f}s. Open the dashboard:  streamlit run app.py")
    finally:
        LOCK.unlink(missing_ok=True)
