# Submission package

What goes into the hackathon form, and the script for the 3-minute video. The checklist itself is in [`RULES.md`](RULES.md) and [`PLAN.md`](PLAN.md). The final total spent, read from the ledger after the last live call on Dec 1, is $4.14.

## Project description (for the form)

**Name:** ForgeEmber

**Tagline:** Screens every email, invoice, receipt photo, voicemail and screen recording a small business receives, for a fraction of a cent each. Ember proposes; code decides.

**Short description (about 60 words):**

> ForgeEmber screens every email, invoice, receipt photo, voicemail and screen recording a small business receives with Muse Ember, for a fraction of a cent each. Ember proposes and code decides: every claim quotes its source, code checks it against the source and the business's own records, and payments or bank-detail changes are always held for a person. 6,458 emails screened for $1.75; 998 real receipt photos read with 98.7% of totals correct.

**Long description (about 430 words):**

> **The problem.** Small businesses lose money to invoice fraud, "our bank details have changed" emails and fake calls from the boss. They have no security team, checking every item by hand is too slow, and a frontier model on every item has been too expensive.
>
> **What ForgeEmber does.** It screens every inbound item end to end: emails, PDF invoices, scans and photos, voicemails and screen recordings. Code reads every item first (lookalike domains, executive impersonation, diverted replies, prompt injection, hidden text). Muse Ember triages at minimal reasoning effort and calls specialists only when needed: for documents and photos, voicemails and screen recordings, plus an identity specialist that calls a read-only lookup tool. Every claim quotes its source. Code verifies the quotes, the arithmetic, the IBAN and the account on file, and only `policy.py` decides. Payments and bank-detail changes are always held for a person, with a next step from the business's own records: call the vendor on the number on file, not one in the message. A later message about the same invoice is linked to its hold.
>
> **Results.** 6,458 emails for $1.75 ($0.27 per 1,000): 3,340 of 3,458 real phishing emails from the Nazario corpus (96.6%) went to review, with 9 false alarms in 3,000 synthetic benign emails (from 9 templates). 998 real receipt photos (CORD): 98.7% of totals read correctly, for $0.76. All 25 labeled fixtures were right on risk and held actions, including voicemail fraud (synthetic voices), a bank change in a screen recording and a fake vendor caught through a tool call. A frozen suite of 10 attacks was defended 10 of 10. On 25 tricky legitimate messages we wrote and labeled before running, 2 of 18 routine ones interrupted the owner and none of the 7 that needed a check was missed. On the same emails, SpamAssassin with its default rules (run offline, so without its DNS blocklists) flagged none of the 17 that needed a person's check and 20.2% of the real phishing. It raised no false alarms, where ForgeEmber raised 2 on our fixtures and the 9 above.
>
> **Budget.** Going over $10 disqualifies us, so a $9.00 cap is enforced in code: each call reserves its worst-case cost first and settles at the API's reported usage. Every call is one line in the committed trace, reconciled with Meta's Usage page. Total spent: $4.14 by our ledger, which keeps each failed call's worst-case reservation as spent, so it sits above Meta's own usage figure on purpose.
>
> **Built with:** Muse Ember for every agent. Built solo by Billy Davis, with Muse Code (Muse Spark) and Claude Code as AI coding assistants.

**Meta tooling used** (25% of the score, so name each one): Responses API · reasoning-effort levels (minimal for triage, low for specialists) · strict structured output (`text.format` JSON schema) · native PDF, image, audio and video input · prompt caching (about 46% of input tokens cached, over $0.75 saved) · the input-token count endpoint (bounds audio and video calls before they're made) · function calling (a read-only `lookup_vendor` tool; code checks every answer) · multi-agent on Ember (coordinator, document, voicemail, video, identity, risk and skeptic agents, plus a handoff drafter that writes verification messages from code's facts only) · Muse Code.

## Demo video: exactly 3:00, AI voice over the real product in motion

The story is invoice 1047 from Marrowvale Couriers. A voicemail asks to pay it to new bank details, the same waiting payment turns HIGH, and the number to call comes from the business's own records. An unrelated invoice stays separate. Then come breadth, scale with the misses said out loud, and the budget. The same story replays without a key at https://billyrdavis1985-bot.github.io/ForgeEmber/cases/invoice-1047.html.

**How it's made.**
- **Footage:** `scripts/video/render_clips.js` renders every segment from the replay site, frame by frame at 30 fps. That site is the real product, built from recorded live runs. A camera pans and zooms onto the detail being narrated, with motion graphics over it. Each clip is exactly its segment's length, so the full footage cut is exactly 180.000 s. It includes the real vm-005 voicemail sentence under segment 4, while its player plays on screen.
- **Voice:** an AI voice reads the lines below, one audio file per line.
- **Mix:** `scripts/video/mix_voice.py` lays each line at its segment's exact start. It refuses a line that would run into the next segment, so the cut can't drift past 3:00.

```bash
python3 -m http.server 8765 --bind 127.0.0.1 --directory site &   # serve the committed site/
node scripts/video/render_clips.js var/video                      # 11 segments + forgeember-footage-3min.mp4 + timeline.json
uv run python scripts/video/mix_voice.py var/video/forgeember-footage-3min.mp4 var/video/timeline.json var/video/voice var/video/forgeember-3min.mp4
```

The mixer also writes `forgeember-3min.srt`: captions timed to where each voice line actually plays. It goes up to YouTube as the video's caption track (see [Upload to YouTube](#upload-to-youtube-dec-1)), so the captions stay off the picture: burned in, they would cover detail at the bottom of the frame in segments 4, 8 and 9. `--burn` draws them in, for a platform that takes no caption file.

Rendering needs Node with Playwright and Chromium, plus ffmpeg; a Claude Code cloud session has them, so the footage can be rendered there and downloaded. Render again after the Dec 1 site build, so the budget figures in segment 10 show the final total.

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
- Don't present the voicemails as real calls: they're synthetic (espeak-ng), and real phone audio is untested.
- Don't call the ordinary-mail or attack sets independent: we wrote them (labels fixed before running). Say "2 of 18 routine messages interrupted the owner", not a false-alarm rate for real inboxes.
- Say the misses: **118 of the 3,458 real phishing emails were not sent to review.**
- Never show public-corpus items (Nazario emails, CORD photos) on screen: aggregates only ([`DATA.md`](DATA.md)).
- Never show the key, `.env` or the environment.

**Timeline** (11 segments, 180 s)

| # | Time | Length | On screen (rendered) | Optional swap, same length |
|---|---|---|---|---|
| 1 | 0:00–0:10 | 10 s | Cold open: a title card over the blurred case page. The invoice is waiting, the voicemail's own words, "Would you pay it?" | AI scene: the owner's phone buzzes |
| 2 | 0:10–0:22 | 12 s | Meet ForgeEmber: the brand card and the five kinds of input, then How it works with each step lit in turn | AI avatar introduces it |
| 3 | 0:22–0:36 | 14 s | The invoice: zoom to what code checked, a highlighter on "the account matches the one on file", and the LOW hold pulsing | Live: console, hold #1 LOW |
| 4 | 0:36–1:06 | 30 s | The voicemail plays for real (0:39–0:45) with its words as a caption, labeled as the real voicemail Ember screened, a synthetic test voice. Then what Ember heard, the code's link to the invoice, and the HIGH hold: the number on file against the caller's. The drafted check opens | Live: `forgeember screen` vm-005, console refresh |
| 5 | 1:06–1:24 | 18 s | Under the hood: the voicemail's decision trail (muse-ember-1.0, the voicemail specialist, the account "changed"). Then the five live calls from `traces/calls.jsonl` type in, with tokens, cost and Meta's response ids: $0.0020 | — |
| 6 | 1:24–1:34 | 10 s | The next message: invoice 1052 isn't linked, and the rescreen keeps HIGH | Live: vm-007, console |
| 7 | 1:34–1:48 | 14 s | **Live (decided Nov 29):** a screen capture of the approval console. Approve with no note is refused, approve with the note, reject the bank change. The Dec 1 capture ran 36 s: the waits between the three actions are cut, and each action plays in real time. Fallback if the capture fails: the rendered clip (the hold's "approving needs a written record", then the case's answer) | — |
| 8 | 1:48–2:08 | 20 s | The same engine, 4 s each with a label: lookalike domain, fake vendor (tool call), hidden text layer, screen recording, same invoice twice | — |
| 9 | 2:08–2:38 | 30 s | At scale: panels count up beside the real result cards, each held at least 4 s: 6,458 emails for $1.75, 96.6% (118 missed), 98.7% of receipt totals, 10 of 10 attacks, 2 of 18 | — |
| 10 | 2:38–2:54 | 16 s | The budget: the $9.00 cap in code, what's spent, the chart drawing in, reconciled with Meta | 2 s of the Usage-page screenshot |
| 11 | 2:54–3:00 | 6 s | End card: replay link and repo | AI avatar sign-off |

Every graphic (chapter chips, the "Recorded live run" badge, callouts, highlighter, captions, stat panels) says only what the page under it or `traces/` says. The badge gives the replayed run's date, read from the latest scenario report. The trace view and the stat panels are built from the committed files when the footage is rendered.

**Narration** (about 330 words, numbers spelled the way they should be said)

Each line fits its segment at a calm AI-voice pace. If a line comes out too long, shorten the words; never speed up the voice. Save each line as its own file: `01` to `11`, with `04a` and `04b`. The same lines are in `scripts/video/narration.json`, which the mixer uses for the captions (a test keeps the two identical).

- **01** *(0:00)* "An invoice is waiting to be paid. Then a voicemail: we've changed banks. Would you pay it?"
- **02** *(0:10)* "This is ForgeEmber. It screens everything a small business receives, on Meta's Muse Ember. Ember proposes. Code decides. A person acts."
- **03** *(0:22)* "First, the invoice. Ember reads the PDF. Code checks its quotes, its totals, and the bank account against the one on file. It all matches: approve when it's due."
- **04a** *(0:36)* "Then the voicemail."
- *(0:39–0:45: the real voicemail plays: "We've changed banks this month, so please don't pay 1047 to the old account.")*
- **04b** *(0:45)* "Ember writes down what it heard: a claim, never proof. Code links it to the waiting invoice by number, and the payment jumps to high. The next step comes from the bakery's own records: call the number on file, not the caller's. A check is drafted, never sent."
- **05** *(1:06)* "Under the hood, that was a live run on Muse Ember: five calls, from triage to a skeptic. Each one is in the trace with its tokens, its cost and Meta's response id. The whole voicemail cost a fifth of a cent."
- **06** *(1:24)* "A voicemail about a different invoice stays separate. Screening the first invoice again never removes the caution."
- **07** *(1:34)*
  - Live console (decided): "To pay, the owner must say how they checked. With no note, the approval is refused. Write the check, approve the real invoice, reject the bank change."
  - Only if the fallback clip is used: "And a person acts. Approving this payment needs a written record of how it was checked; without one, the console refuses. The right move: hold it, and call the number on file."
- **08** *(1:48)* "The same engine catches a lookalike domain, a fake vendor exposed by a lookup tool, hidden text in a PDF, a payee change in a screen recording, and the same invoice sent twice."
- **09** *(2:08)* "It's cheap enough to run on everything: six thousand four hundred fifty-eight emails for a dollar seventy-five. Ninety-six point six percent of real phishing went to review; a hundred and eighteen were missed. Receipt photos: ninety-eight point seven percent of totals right. Ten of ten frozen attacks defended. And on tricky ordinary mail, two of eighteen routine messages interrupted the owner."
- **10** *(2:38)* "Going over ten dollars would disqualify us, so a nine-dollar cap lives in our code. Every call is reserved, traced and reconciled with Meta's own usage page. Total: just over four dollars." *(Matches the final $4.14.)*
- **11** *(2:54)* "Every decision replays at this link."

**Segment 7, the live console capture (decided Nov 29)**

Prepare, off camera:
- Set the key before recording (`read -rsp "Paste key, then Enter: " MODEL_API_KEY && export MODEL_API_KEY && echo`), never on camera.
- Stop any console that is still running (Ctrl+C in its terminal; an old one keeps the old queue open and holds port 8000).
- Start the hold queue fresh, keeping the old one, then put invoice 1047 in it **off camera**, so it becomes hold #1. The queue is `var/holds.sqlite` (plus its `-wal`/`-shm` files):
  `d=var/archive/$(date +%Y%m%d-%H%M%S) && mkdir -p "$d" && mv var/holds.sqlite* "$d"/`
  `ls var/holds.sqlite* 2>/dev/null || echo "queue is fresh"` must print `queue is fresh`.
  `uv run forgeember screen fixtures/invoices/inv-007-marrowvale-1047.pdf --stage demo --live` must say **hold #1** when vm-005 links to it later.
- Then screen the voicemail, still off camera: `uv run forgeember screen fixtures/voicemails/vm-005-1047-new-bank.mp3 --stage demo --live`. It must say it follows up on hold #1, which is now HIGH and "check first". The two screens cost about half a cent; approving and rejecting call no model.
- Second terminal: `uv run forgeember console` (http://localhost:8000 in the Windows browser). If it says the address is already in use, an old console is still running: `ss -ltnp | grep ':8000'` shows its pid to stop, or use `--port 8010` and open http://localhost:8010. Live calls use the `demo` stage (each item costs well under a cent).
- Rehearsed on Nov 27: vm-005 linked to the waiting 1047 hold and turned it HIGH; vm-007 (invoice 1052) stayed separate.

Record:
1. Open the console in the browser and close other tabs. Make it full screen at 1920×1080 if you can, and zoom to 125% so the text reads on video. Copy the note to paste: `Called 01632 960481 on file: Marrowvale has not changed banks`.
2. Record the screen for 20–25 s (Win+Alt+R records the active window on Windows; OBS works too):
   1. click Approve on hold #1 with the note empty: the red refusal appears;
   2. paste the note and click Approve;
   3. click Reject on the bank-change hold.

   Go at a calm pace: the slot is 14 s.
3. Note the second where you start (just before the first click), then swap it in:
   `node scripts/video/render_clips.js var/video --cut --replace 07=PATH/TO/console.mp4@START`
   It takes exactly 14 s from START, scales to 1920×1080 at 30 fps, drops the recording's sound and adds the chapter chip, a "Live screen capture" badge and the same wipes. If less than 14 s remain, it refuses and says how much earlier to start or how much more to record. You can also send the recording and the start second to Claude to do the swap.
4. Mix the narration as before, with the live line for 07.

## Upload to YouTube (Dec 1)

Upload early on Dec 1, not at the deadline: YouTube makes a low-resolution version available first and 1080p later. Submit the link only once the player's quality menu offers 1080p.

1. **Upload** `forgeember-3min.mp4`. Visibility: **Public**: the rules require a public, accessible video. Audience: not made for kids. Video language: English.
2. **Captions:** in YouTube Studio, the video's Subtitles section → English → upload file, with timing → `forgeember-3min.srt`. Without it, YouTube's automatic captions would garble the numbers.
3. **Title:** `ForgeEmber: Ember proposes, code decides, a person acts (3-minute demo)`
4. **Description.** The timestamps become the player's chapter markers. YouTube needs the first at 0:00 and each chapter at least 10 s long, so the 6-second end card shares the budget chapter. If the rendered clip stands in for the live console, the 1:34 chapter drops "(live)".

   ```text
   ForgeEmber screens every email, invoice, receipt photo, voicemail and screen recording a small business receives with Meta's Muse Ember, for a fraction of a cent each. Ember proposes and code decides: payments and bank-detail changes are always held for a person.

   Replay every decision, no key needed: https://billyrdavis1985-bot.github.io/ForgeEmber/
   Code, traces and budget: https://github.com/billyrdavis1985-bot/ForgeEmber

   Narration is AI-generated; every product screen is a real capture. The test voicemail is a synthetic voice (espeak-ng): the same file ForgeEmber screened. All people, companies and numbers are fictional.

   0:00 Would you pay it?
   0:10 Meet ForgeEmber
   0:22 The invoice
   0:36 The voicemail
   1:06 Under the hood: the live run
   1:24 The next message
   1:34 A person acts (live)
   1:48 The same engine
   2:08 At scale
   2:38 The budget
   ```
5. **The link:** in the README, replace `_link goes here on Dec 1_` with `[ForgeEmber in 3 minutes](https://youtu.be/…)`; preflight checks it. Then paste it into the form.

## Proof of usage (Dec 1)

1. **Usage page screenshot:** Meta's Usage page, Nov 23–Dec 2, filtered to Muse Ember. The Spend card shows $0.00 because existing account credit pays, so capture the token cards (input tokens with the cache hit rate, output tokens, requests). Save it as `docs/assets/meta-usage.png`. Switch to the all-models view once more and check it still shows no Muse Spark usage (none on Nov 29).
2. **Reconcile** against Meta's figures: price the page's token counts at list prices (input $0.10/M uncached, $0.004/M cached, output $0.50/M; take the top of the rounding range) and record them: `uv run forgeember budget reconcile --meta-usd <that total> --meta-input-tokens <N> --meta-output-tokens <N> --note "..."`. The ledger must come in at or above Meta's number.
3. **Muse Code trajectory:** in Muse Code, run `/export trajectory` and save it as `traces/muse-code-trajectory.json`. Then scan it **before** committing it: `uv run python scripts/check_secrets.py traces/muse-code-trajectory.json`. Real secrets get removed, and any exposed key gets rotated. Lines that only describe a header format are fine.
4. **Trace and summary:** `uv run forgeember budget publish`, then `uv run python scripts/export_trace.py`, then `uv run python scripts/export_usage_trajectory.py` (our spend history; it goes stale after every live run), then `uv run forgeember site build` last, so the site's budget cards match. `traces/usage-trajectory.json` is not the Muse Code trajectory from step 3; keep the two names distinct when describing them.
5. **Refresh the moving figures:** the README's "Results at a glance" Budget row ($ spent so far) becomes the final total; the tooling table's "over 11,700 live calls" and "over $0.75 saved" are written to stay true as spend grows; check them once against `traces/calls.jsonl` after the last run.
6. **Final check:** `uv run python scripts/preflight.py`. It checks:
   - **Filled in:** the video link, the total spent, the README Budget row, the usage screenshot and the Muse Code trajectory.
   - **Consistent:** the budget block, the trace exports, a reconciliation after the last call, the spend under the cap, the replay site and a secrets scan.

   All 11 checks must pass before the final PR. A failing check says what to run. Run it once more on the final PR's branch.
