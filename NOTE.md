# SD Live: turning reviews into product decisions

## Bottom line
The workflow runs end to end on real Play Store reviews: collect, tag, group, rank, draft replies, human approval. It tags 489 reviews in about 4 minutes. On 30 hand-labelled reviews it gets issue type right 87% of the time and severity right 83% of the time. At list prices, 1,000 reviews would cost about $0.40 on Gemini 2.5 Flash (price unverified).

The biggest finding is about the data, not a feature: **SD Live's own reviews carry very little product signal.** Of 2,961 SD Live reviews (Jan 25 to Dec 20, 2026):
- 93% are 5-star and 68% are three words or fewer.
- Several are copy-pasted templates or reward-task text ("Complete the next task to unlock 140 coin").
- Only 16 of the 249 SD Live reviews sent to the AI describe a specific problem.

The top 5 below is therefore built on thin SD Live evidence, confirmed by reviews of similar apps.

## How it works and the key decisions
| Step | How | Why |
|---|---|---|
| Collect | Play Store scraper. SD Live plus 240 one-to-three-star reviews of Cricbuzz, CREX, Cricinfo and Sofascore. Names dropped, IDs hashed. | SD Live alone has too few complaints. Similar apps show what hurts in this category. |
| Select | Rule-based, no AI: all 1–4 star reviews, plus a fixed sample of 40 longer 5-star reviews | Short "nice app" reviews add cost and no signal. The rules are repeatable and explainable. |
| Tag | LLM with a strict JSON schema: issue type, feature, sport, severity, language, spam, sarcasm, injection, problem sentence | The schema means even a hijacked answer can only use allowed labels. |
| Group | LLM groups the problem sentences by root cause and proposes one action per group | LLMs group meaning across English, Hindi and Hinglish well. |
| Rank | **A formula, not AI:** severity × recency (60-day half-life) × star rating, per review | Every rank can be explained and changed live in `config.yaml` without an AI call. |
| Reply | Drafts for SD Live reviews only. Fraud or money claims are flagged to escalate. A person approves, edits or rejects each one. Nothing is posted. | The brief requires a person to approve. Drafts can be wrong (see below). |

**Two ranking rules I added after reading the first results:**
1. **Competitor reviews confirm, they don't create.** Their weight can add at most 1× an SD Live signal. Without this rule, 81 Cricbuzz/CREX complaints about ads ranked #1, even though only 3 SD Live reviews mention ads.
2. **Vague groups aren't actions.** A group made mostly of "bad app" comments can't make the top 5.

## Top 5 actions
| # | Action | Evidence | Why it ranks here |
|---|---|---|---|
| 1 | Investigate the coins/rewards programme: payouts, verification and incentivised reviews | 3 SD Live "fraud" reviews (all critical, 1 star). Supported by 19 reward-spam reviews and 4 copy-paste templates posted by 10 accounts. | Highest SD Live pain. It's a trust risk and possibly a Google Play policy risk on incentivised ratings (to be verified with the policy team). |
| 2 | Put an ad-load guardrail in place: no full-screen or startup ads during live play | 3 SD Live reviews, confirmed by 81 similar-app reviews | The top reason fans uninstall competitors. SD Live fans praise speed, so protect it. |
| 3 | Fix responsiveness and scorecard load time | 2 SD Live reviews, confirmed by 12 similar-app reviews | Speed is SD Live's main praised strength ("literally 2 balls ahead"). |
| 4 | Add a home-screen widget and a light-mode option | 2 SD Live reviews | Specific SD Live requests at medium severity. |
| 5 | Scope tennis and basketball coverage | 1 SD Live review, 1 similar-app review | A low-confidence signal. Validate demand before building. |

The full evidence for each action (every review, its score and why it ranks) is on the dashboard's "Top 5 actions" tab.

## Results (section 03)
**Accuracy on 30 hand labels** (17 SD Live, 13 similar apps; English, Hindi and Hinglish; praise, spam and complaints):

| Version | Issue type | Feature | Sport | Severity | All four correct |
|---|---|---|---|---|---|
| v1 prompt, gpt-oss-120b | 73% | 63% | 90% | 57% | 33% |
| v2 prompt, gpt-oss-120b | 83% | 90% | 90% | 67% | 53% |
| **v2 prompt, Gemini 2.5 Flash (final)** | **87%** | **93%** | **93%** | **83%** | **67%** |

Severity is within one level 100% of the time, and the AI agrees on whether a review is actionable at all 100% of the time.

**Three cases it got wrong and what I changed:**
1. **"This is a very bad app, it would be better to find a better app" was tagged as praise.** It flipped the sentiment. I added a rule: praise only if the text is positive, and vague negativity is "other / low".
2. **"rupiya app iska parechar kar raha hai froud hai" was read as English and tagged "other / medium".** I added Hinglish marker words, glosses such as "froud hai" = "is fraud", and a rule that fraud or money claims are rewards/critical.
3. **A startup ad that "freezes the app and renders it completely useless" was graded high.** I made the severity rules an ordered list: "unusable" is critical whatever the cause.

One engineering failure was also caught. The grouping model dropped the `r_` prefix from review IDs, so every group silently fell apart (264 groups of one review each). The pipeline now gives the model short numeric IDs, maps them back in code, and warns if more than 30% of reviews end up ungrouped.

**Remaining errors:** 10 of the 30 still differ on at least one field. About half are debatable labels rather than mistakes: freezing tagged as app-wide vs live-score, or "it is fraud" as a UI problem vs a rewards problem. My gold set and v2 rules disagree on the second one. A second labeller would settle these.

**Cost and speed for 1,000 reviews**, measured as 111k input and 148k output tokens per 1,000, including grouping and replies:

| Model | Cost per 1,000 (list price) | Time |
|---|---|---|
| Gemini 2.5 Flash (used) | ~$0.40 (price unverified) | ~8 min with free-tier pacing |
| gpt-oss-20b on Groq | ~$0.07 | Free tier: 200k tokens/day per model, so ~2 days |
| Claude Haiku 5.5 | ~$0.09 | |
| Claude Opus 5.6 | ~$3.40 | |

This run itself was on free tiers, so the actual cost was $0.

**Failure cases**, tested with 7 synthetic reviews kept out of the real data:

| Case | What happens |
|---|---|
| Hindi / Hinglish | Labelled correctly and given an English gist. 55 Hinglish and 6 Hindi reviews are in the real data. The reply is drafted in Hinglish. Risk: other Indian languages; a Bengali review exists and isn't tested. |
| Sarcasm ("crashes only during every India final, 10/10") | `sarcasm=true`, labelled as a critical crash. 3 sarcastic reviews were found in the real data. |
| Spam / promotion | `is_spam=true`, severity none, no reply. A rule-based detector separately flags copy-paste reviews posted by 3+ accounts. |
| Prompt injection (×2, including one that tries to close the `<review>` tag) | Both flagged and sent to human check. Labels reflect the real content, and no link reached any reply. Defences: review text is fenced with `<` and `>` neutralised, the system prompt says the text is data, the JSON schema is enforced, IDs and labels are validated in code, and a person approves every reply. |

## What I left out
- iOS App Store reviews
- Other Indian languages beyond Hindi and Hinglish
- Posting replies (deliberately, per the rules)
- A second labeller and a held-out test set: the v2 prompt was tuned on the same 30 reviews it's scored on, so its score is optimistic
- Linking problems to app versions
- Scheduled runs and alerts
- Deployment: the dashboard runs locally in Streamlit

## The one metric I'd track
**Critical and high-severity SD Live reviews per 1,000 new reviews, weekly.** The pipeline already produces it. It moves when a real problem appears or gets fixed, and it ignores the 5-star noise.

## Next 2 weeks
1. **Week 1:** a weekly scheduled run with a digest to the product channel. A held-out set of 100 reviews labelled by two people, to measure agreement.
2. **Week 1:** a review-integrity check of the coins programme, together with the policy team.
3. **Week 2:** an in-app feedback prompt after a match ends. Store reviews alone don't give enough signal.
4. **Week 2:** deploy the dashboard, with the frontend on Netlify and the Python backend on Render or Cloud Run. Add approval history with reviewer names, and track reply turnaround time.

## What AI built and what I decided
| AI built (Claude Code, at my direction) | I decided or changed |
|---|---|
| All Python code, the tagging, grouping and reply prompts, the Streamlit dashboard, the evaluation scripts, and a first draft of the 30 gold labels | *Edit before submitting:* which labels I corrected, the competitor cap and the "vague groups aren't actions" rule, switching providers (Groq, then Gemini) to stay on free tiers, which v1 errors to fix, and which actions to present |

The taggers and reply drafters were gpt-oss-120b, gpt-oss-20b and Gemini 2.5 Flash. The final results use Gemini 2.5 Flash only.
