# Submission package

What goes into the hackathon form, and the script for the 3-minute video. The checklist itself is in [`RULES.md`](RULES.md) and [`PLAN.md`](PLAN.md). The one value left to fill is the final total spent, ⟨$Z⟩: read it from the ledger on Dec 1, after the video's live calls (it was $4.14 on Nov 28).

## Project description (for the form)

**Name:** ForgeEmber

**Tagline:** Screens every email, invoice, receipt photo, voicemail and screen recording a small business receives, for a fraction of a cent each. Ember proposes; code decides.

**Short description (about 60 words):**

> ForgeEmber screens every email, invoice, receipt photo, voicemail and screen recording a small business receives with Muse Ember, for a fraction of a cent each. Ember proposes and code decides: every claim quotes its source, code checks it against the source and the business's own records, and payments or bank-detail changes are always held for a person. 6,458 emails screened for $1.75; 998 real receipt photos read with 98.7% of totals correct.

**Long description (about 350 words):**

> **The problem.** Small businesses lose money to invoice fraud, "our bank details have changed" emails and fake calls from the boss. They have no security team, checking every item by hand is too slow, and a frontier model on every item has been too expensive.
>
> **What ForgeEmber does.** It screens every inbound item end to end: emails, PDF invoices, scans and photos, voicemails and screen recordings. Code reads every item first (lookalike domains, executive impersonation, diverted replies, prompt injection, hidden text). Muse Ember triages at minimal reasoning effort and calls specialists only when needed: for documents and photos, voicemails and screen recordings, plus an identity specialist that calls a read-only lookup tool. Every claim quotes its source. Code verifies the quotes, the arithmetic, the IBAN and the account on file, and only `policy.py` decides. Payments and bank-detail changes are always held for a person, with a next step from the business's own records: call the vendor on the number on file, not one in the message. A later message about the same invoice is linked to its hold.
>
> **Results.** 6,458 emails for $1.75 ($0.27 per 1,000): 3,340 of 3,458 real phishing emails from the Nazario corpus (96.6%) went to review, with 9 false alarms in 3,000 synthetic benign emails (from 9 templates). 998 real receipt photos (CORD): 98.7% of totals read correctly, for $0.76. All 25 labeled fixtures were right on risk and held actions, including voicemail fraud, a bank change in a screen recording and a fake vendor caught through a tool call. A frozen suite of 10 attacks was defended 10 of 10. On 25 tricky legitimate messages we wrote and labeled before running, 2 of 18 routine ones interrupted the owner and none of the 7 that needed a check was missed.
>
> **Budget.** Going over $10 disqualifies us, so a $9.00 cap is enforced in code: each call reserves its worst-case cost first and settles at the API's reported usage. Every call is one line in the committed trace, reconciled with Meta's Usage page. Total spent: ⟨$Z⟩.
>
> **Built with:** Muse Ember for every agent. Built solo by Billy Davis, with Muse Code (Muse Spark) and Claude Code as AI coding assistants.

**Meta tooling used** (25% of the score, so name each one): Responses API · reasoning-effort levels (minimal for triage, low for specialists) · strict structured output (`text.format` JSON schema) · native PDF, image, audio and video input · prompt caching (about 46% of input tokens cached, over $0.75 saved) · the input-token count endpoint (bounds audio and video calls before they're made) · function calling (a read-only `lookup_vendor` tool; code checks every answer) · multi-agent on Ember (coordinator, document, voicemail, video, identity, risk and skeptic agents, plus a handoff drafter that writes verification messages from code's facts only) · Muse Code.

## Demo video: exactly 3:00, AI voice over the real product in motion

The story is invoice 1047 from Marrowvale Couriers. A voicemail asks to pay it to new bank details, the same waiting payment turns HIGH, and the number to call comes from the business's own records. An unrelated invoice stays separate. Then come breadth, scale with the misses said out loud, and the budget. The same story replays without a key at https://billyrdavis1985-bot.github.io/ForgeEmber/cases/invoice-1047.html.

**How it's made.**
- **Footage:** `scripts/video/render_clips.js` renders every segment from the replay site, frame by frame at 30 fps. That site is the real product, built from recorded live runs. Each clip is exactly its segment's length, so the full footage cut is exactly 180.000 s. It includes the real vm-005 voicemail sentence under segment 4, while its player plays on screen.
- **Voice:** an AI voice reads the lines below, one audio file per line.
- **Mix:** `scripts/video/mix_voice.py` lays each line at its segment's exact start. It refuses a line that would run into the next segment, so the cut can't drift past 3:00.

```bash
python3 -m http.server 8765 --bind 127.0.0.1 --directory site &   # serve the committed site/
node scripts/video/render_clips.js var/video                      # 10 clips + forgeember-footage-3min.mp4 + timeline.json
uv run python scripts/video/mix_voice.py var/video/forgeember-footage-3min.mp4 var/video/timeline.json var/video/voice var/video/forgeember-3min.mp4
```

Rendering needs Node with Playwright and Chromium, plus ffmpeg; a Claude Code cloud session has them, so the footage can be rendered there and downloaded. Render again after the Dec 1 site build, so the budget cards in segment 9 show the final total.

**Rules for the AI parts**
- **Show only the real product:** every shot of ForgeEmber is a real capture, either these rendered clips or your own screen recording. An AI scene or avatar may set up the problem or introduce the video. It never shows a made-up screen or number ("the demo shows only what was built during the event").
- **Licenses:** voice, avatar and music come from tools whose terms let you publish what they make. Use your own voice clone or a stock voice, never a real person's.
- **Budget:** nothing used to make the video may run on the Meta Model API account (the Playground included). That spend counts toward the $10 and the ledger can't see it.
- **Disclosure:** the video description says "Narration is AI-generated; every product screen is a real capture."
- **Exact length:** a replacement shot (live capture, avatar, AI scene) is trimmed to the exact length of the clip it replaces, never stretched. Check the export with `ffprobe` (180.0 s, 1920×1080, 30 fps).

**Don't say** (the README and the reviews depend on this)
- Don't present the false-alarm figure as a real inbox: it's 9 of 3,000 *synthetic* benign emails from 9 templates.
- Don't call Gate A a blind test: `triage.v5`'s 100% routing came after seeing the `triage.v4` failures. The video doesn't need Gate A at all.
- Receipts are **98.7%**, not 99.0%.
- Don't call the ordinary-mail or attack sets independent: we wrote them (labels fixed before running). Say "2 of 18 routine messages interrupted the owner", not a false-alarm rate for real inboxes.
- Say the misses: **118 of the 3,458 real phishing emails were not sent to review.**
- Never show public-corpus items (Nazario emails, CORD photos) on screen: aggregates only ([`DATA.md`](DATA.md)).
- Never show the key, `.env` or the environment.

**Timeline** (10 segments, 180 s)

| # | Time | Length | Footage (rendered clip) | Optional swap, same length |
|---|---|---|---|---|
| 1 | 0:00–0:12 | 12 s | `01-hook`: the case page's question, "Which payment would you hold?" | AI scene: a bakery owner's phone buzzes with a voicemail |
| 2 | 0:12–0:27 | 15 s | `02-what-it-is`: home page, "Ember proposes; code decides", How it works | AI avatar introduces ForgeEmber |
| 3 | 0:27–0:42 | 15 s | `03-invoice-arrives`: step 1, what code checked, the LOW hold | Live: console, hold #1 LOW |
| 4 | 0:42–1:12 | 30 s | `04-the-voicemail`: step 3; the player plays the real voicemail (0:45–0:51), what Ember heard, the link, the HIGH hold, the drafted check | Live: `forgeember screen` vm-005, console refresh |
| 5 | 1:12–1:24 | 12 s | `05-stays-separate`: invoice 1052 not linked; the rescreen keeps HIGH | Live: vm-007, console |
| 6 | 1:24–1:42 | 18 s | `06-the-answer`: the case's answer | **Live (recommended):** approve with no note is refused, approve with the note, reject the bank change |
| 7 | 1:42–2:07 | 25 s | `07-the-same-engine`, 5 s each: em-001 lookalike domain, em-008 lookup tool, at-04 the two IBANs (hidden layer and page), vd-001 screen recording playing, the duplicate invoice | — |
| 8 | 2:07–2:37 | 30 s | `08-results`: email and receipt cards, attack suite, ordinary mail | — |
| 9 | 2:37–2:55 | 18 s | `09-budget`: the $9.00 hard cap in code, the budget cards (spent, headroom, calls traced, Meta's figure), the spend-against-cap chart | 2 s of the Usage-page screenshot |
| 10 | 2:55–3:00 | 5 s | `10-end-card`: replay link and repo | AI avatar sign-off |

**Narration** (about 350 words, numbers spelled the way they should be said)

Each line fits its segment at a calm AI-voice pace. If a line comes out too long, shorten the words; never speed up the voice. Save each line as its own file: `01` to `10`, with `04a` and `04b`.

- **01** *(0:00)* "A bakery's courier invoice is waiting to be paid. Then a voicemail says: we've changed banks. Pay invoice ten forty-seven to our new account. Would you?"
- **02** *(0:12)* "This is ForgeEmber. It screens everything a small business receives, emails, invoices, receipt photos, voicemails and screen recordings, with Meta's Muse Ember. Ember proposes. Code decides. A person acts."
- **03** *(0:27)* "First, the invoice. Ember reads the PDF. Code checks its quotes, its totals, and the bank account against the one on file. It all matches: approve when it's due."
- **04a** *(0:42)* "Then the voicemail."
- *(0:45–0:51: the real voicemail plays: "We've changed banks this month, so please don't pay 1047 to the old account.")*
- **04b** *(0:51)* "Ember writes down what it heard: a claim, never proof. Code links it to the waiting invoice by number, and the payment jumps to high. The next step comes from the bakery's records: call the number on file, not the caller's. A check is drafted, never sent."
- **05** *(1:12)* "A second voicemail is about a different invoice, so it stays separate. And screening the first invoice again never removes the caution."
- **06** *(1:24)*
  - With the rendered clip: "So, which payment would you hold? Ten forty-seven, until you've called the number already in your records. Approving a hold like this needs a written note of how it was checked."
  - With the live console: "To pay, the owner must say how they checked. With no note, the approval is refused. They call the number on file, write it down, approve the real invoice, and reject the bank change."
- **07** *(1:42)* "The same engine catches a lookalike sender domain, a fake vendor exposed by a lookup tool call, a PDF whose hidden text shows one account while the page shows another, a payee change in a screen recording, and the same invoice sent twice."
- **08** *(2:07)* "It's cheap enough to run on everything. Six thousand four hundred fifty-eight emails for a dollar seventy-five. Ninety-six point six percent of real phishing went to review; a hundred and eighteen were missed. Nine hundred ninety-eight receipt photos, ninety-eight point seven percent of totals right. Ten of ten frozen attacks defended. On tricky ordinary mail, two of eighteen routine messages interrupted the owner."
- **09** *(2:37)* "Going over ten dollars would disqualify us, so a nine-dollar cap lives in our code. Every call reserves its worst case first, is logged in the trace, and is reconciled with Meta's own usage page. Total: just over four dollars." *(Match the final ⟨$Z⟩.)*
- **10** *(2:55)* "Every decision replays at this link."

**For the live console segments (3 to 6, optional)**
- Set the key before recording (`read -rsp "Paste key, then Enter: " MODEL_API_KEY && export MODEL_API_KEY && echo`), never on camera.
- Big terminal font (Ctrl+= in VS Code), other tabs closed.
- Stop any console that is still running (Ctrl+C in its terminal; an old one keeps the old queue open and holds port 8000).
- Start the hold queue fresh, keeping the old one, then put invoice 1047 in it **off camera**, so segment 3 opens on hold #1 already waiting. The queue is `var/holds.sqlite` (plus its `-wal`/`-shm` files):
  `d=var/archive/$(date +%Y%m%d-%H%M%S) && mkdir -p "$d" && mv var/holds.sqlite* "$d"/`
  `ls var/holds.sqlite* 2>/dev/null || echo "queue is fresh"` must print `queue is fresh`.
  `uv run forgeember screen fixtures/invoices/inv-007-marrowvale-1047.pdf --stage demo --live` must say **hold #1** when vm-005 links to it later.
- Second terminal: `uv run forgeember console` (http://localhost:8000 in the Windows browser). If it says the address is already in use, an old console is still running: `ss -ltnp | grep ':8000'` shows its pid to stop, or use `--port 8010` and open http://localhost:8010. Live calls use the `demo` stage (each item costs well under a cent).
- Rehearsed on Nov 27: vm-005 linked to the waiting 1047 hold and turned it HIGH; vm-007 (invoice 1052) stayed separate.

## Proof of usage (Dec 1)

1. **Usage page screenshot:** Meta's Usage page, Nov 23–Dec 2, filtered to Muse Ember. The Spend card shows $0.00 because existing account credit pays, so capture the token cards (input tokens with the cache hit rate, output tokens, requests). Save it as `docs/assets/meta-usage.png`. Switch to the all-models view once more and check it still shows no Muse Spark usage (none on Nov 29).
2. **Reconcile** against Meta's figures: price the page's token counts at list prices (input $0.10/M uncached, $0.004/M cached, output $0.50/M; take the top of the rounding range) and record them: `uv run forgeember budget reconcile --meta-usd <that total> --meta-input-tokens <N> --meta-output-tokens <N> --note "..."`. The ledger must come in at or above Meta's number.
3. **Muse Code trajectory:** in Muse Code, run `/export trajectory` and save it as `traces/muse-code-trajectory.json`. Then scan it **before** committing it: `uv run python scripts/check_secrets.py traces/muse-code-trajectory.json`. Real secrets get removed, and any exposed key gets rotated. Lines that only describe a header format are fine.
4. **Trace and summary:** `uv run forgeember budget publish`, then `uv run python scripts/export_trace.py`, then `uv run python scripts/export_usage_trajectory.py` (our spend history; it goes stale after every live run), then `uv run forgeember site build` last, so the site's budget cards match. `traces/usage-trajectory.json` is not the Muse Code trajectory from step 3; keep the two names distinct when describing them.
5. **Refresh the moving figures:** the README's "Results at a glance" Budget row ($ spent so far) becomes the final total; the tooling table's "over 11,700 live calls" and "over $0.75 saved" are written to stay true as spend grows; check them once against `traces/calls.jsonl` after the last run.
6. **Final check:** `uv run python scripts/preflight.py`. It checks:
   - **Filled in:** the video link, ⟨$Z⟩, the README Budget row, the usage screenshot and the Muse Code trajectory.
   - **Consistent:** the budget block, the trace exports, a reconciliation after the last call, the spend under the cap, the replay site and a secrets scan.

   All 11 checks must pass before the final PR. A failing check says what to run. Run it once more on the final PR's branch.
