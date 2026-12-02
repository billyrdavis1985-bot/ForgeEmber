// Render the demo video from the replay site: the real product in motion, with motion graphics.
//
//   python3 -m http.server 8765 --bind 127.0.0.1 --directory site &   # the committed site/
//   node scripts/video/render_clips.js OUT_DIR [segment ...]           # all segments, or some
//   node scripts/video/render_clips.js OUT_DIR --cut                   # reassemble the full cut
//   node scripts/video/render_clips.js OUT_DIR --cut --replace 07=console.mp4@3.5
//       swap a segment for a live screen capture: exactly the segment's length from 3.5 s into
//       the recording, scaled to 1920x1080 at 30 fps, with the segment's chip, a "Live screen
//       capture" badge and the same wipes laid over it
//
// Every frame is a capture of a real page at an exact time, so each segment lasts exactly its
// length at 30 fps and the full cut is exactly 3:00. The replay site is built from recorded live
// runs on Muse Ember; nothing here calls a model.
//
// What moves:
//   camera     the page pans and zooms (a transform on <body>) onto an element or an exact phrase
//   graphics   chapter chips, a "recorded live run" badge, callouts with connector lines, a
//              highlighter sweep, a caption under the voicemail, title cards, stat panels that
//              count up, wipes between segments. They sit in a layer above the page and say only
//              what the page and traces/ say.
//   pages      the trace view is generated here from traces/calls.jsonl (the real calls); the
//              end card is scripts/video/end_card.html. Both animate through window.__fe_frame(t).
//
// Needs Node with Playwright and Chromium, and ffmpeg. Writes OUT_DIR/<segment>.mp4 (1920x1080,
// H.264, a keyframe each second), OUT_DIR/forgeember-footage-3min.mp4 (all segments plus the
// vm-005 voicemail excerpt) and OUT_DIR/timeline.json.

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const FPS = 30;
const VIEW = { width: 1280, height: 720 };
const SCALE = 1.5; // 1920x1080 frames, text rendered at high DPI
const BASE = process.env.SITE_URL || "http://127.0.0.1:8765/";
const ROOT = path.resolve(__dirname, "..", "..");
const ACCENT = "232, 89, 12";

// ----------------------------------------------------------------------------- real data
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function caseRun() {
  // The replayed 1047 run is the latest scenario report; its name carries the run's time.
  const dir = path.join(ROOT, "traces", "scenarios");
  const file = fs.readdirSync(dir).filter((f) => f.startsWith("invoice-1047-")).sort().pop();
  const m = file.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/);
  const end = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return { end, label: `${MONTHS[end.getUTCMonth()]} ${end.getUTCDate()}, ${end.getUTCFullYear()}` };
}

function voicemailCalls(run) {
  // The vm-005 model calls of that run (token-count calls have no prompt version).
  const itemId = readJson("traces/demo/receipts/vm-005.json").item_id;
  const lines = fs.readFileSync(path.join(ROOT, "traces", "calls.jsonl"), "utf8").split("\n");
  const all = lines.filter(Boolean).map((l) => JSON.parse(l));
  const inRun = all.filter((c) => {
    const ts = new Date(c.ts);
    return c.item_id === itemId && ts <= run.end && run.end - ts < 10 * 60 * 1000;
  });
  return { model: inRun.filter((c) => c.prompt_version), counts: inRun.filter((c) => !c.prompt_version) };
}

const RUN = caseRun();
const SNAPSHOT = readJson("traces/budget-snapshot.json");
const dollars = (nusd, places = 2) => `$${(nusd / 1e9).toFixed(places)}`;
const LIVE = `Recorded live run · muse-ember-1.0 · ${RUN.label}`;
const LIVE_RUNS = "Recorded live runs · muse-ember-1.0";
const LIVE_CAPTURE = "Live screen capture · ForgeEmber approval console";

// ----------------------------------------------------------------------------- the trace page
function tracePage(out) {
  const { model, counts } = voicemailCalls(RUN);
  const fmt = (n) => n.toLocaleString("en-US");
  const rows = model.map((c) => {
    const cached = c.cached_input_tokens ? ` (${fmt(c.cached_input_tokens)} cached)` : "";
    return [
      c.ts.slice(11, 19),
      c.agent_role,
      c.prompt_version,
      c.reasoning_effort,
      `${fmt(c.input_tokens)} in${cached}`,
      `${fmt(c.output_tokens)} out`,
      `$${c.cost_usd.toFixed(6)}`,
      c.api_response_id,
    ];
  });
  const total = model.reduce((a, c) => a + c.cost_nusd, 0);
  const countCost = counts.reduce((a, c) => a + c.cost_nusd, 0);
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:#0f0f0e;color:#e9e7df;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace}
  main{padding:96px 48px 0}
  .path{color:#f08a5d;font-size:15px;letter-spacing:.04em;margin-bottom:6px}
  h1{font:700 30px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0 0 26px;color:#fff}
  table{border-collapse:collapse;width:100%;font-size:13.5px}
  th{color:#8f8d85;font-weight:600;text-align:left;padding:0 14px 10px 0;border-bottom:1px solid #2e2d29}
  td{padding:11px 12px 11px 0;border-bottom:1px solid #22211e;white-space:nowrap}
  td.ok{color:#3ccf7a} td.agent{color:#fff;font-weight:700} td.cost{color:#f0b45a} td.id{color:#9fb7ff}
  tr{opacity:0} tr:first-child{opacity:1} .total{margin-top:22px;font-size:20px;color:#fff;opacity:0}
  .total b{color:#f08a5d} .note{color:#8f8d85;font-size:14px;margin-top:8px;opacity:0}
  </style></head><body><main>
  <div class="path">traces/calls.jsonl · item vm-005 · ${esc(RUN.label)}, ${model[0].ts.slice(11, 16)} UTC</div>
  <h1>The live run behind the voicemail: every call to Muse Ember</h1>
  <table><tr><th></th><th>time</th><th>agent</th><th>prompt</th><th>effort</th><th>tokens</th><th></th><th>cost</th><th>Meta response id</th></tr>
  ${rows
    .map(
      (r) =>
        `<tr><td class="ok">✓</td><td>${r[0]}</td><td class="agent">${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td><td>${r[4]}</td><td>${r[5]}</td><td class="cost">${r[6]}</td><td class="id" data-full="${esc(r[7])}"></td></tr>`,
    )
    .join("\n")}
  </table>
  <div class="total">${model.length} model calls for this voicemail: <b>${dollars(total, 4)}</b></div>
  <div class="note">plus ${counts.length} token-count calls (${dollars(countCost, 4)}) that bound each call before it is sent · every call reserved and settled in the ledger</div>
  </main><script>
  const rows=[...document.querySelectorAll('tr')].slice(1);
  window.__fe_frame=(t)=>{
    rows.forEach((tr,i)=>{const t0=0.5+i*1.0;const q=Math.max(0,Math.min(1,(t-t0)/0.35));tr.style.opacity=q;
      const id=tr.querySelector('.id');const full=id.dataset.full;const n=Math.round(full.length*Math.max(0,Math.min(1,(t-t0-0.15)/0.55)));id.textContent=full.slice(0,n);});
    const tt=0.5+rows.length*1.0+0.2;
    document.querySelector('.total').style.opacity=Math.max(0,Math.min(1,(t-tt)/0.4));
    document.querySelector('.note').style.opacity=Math.max(0,Math.min(1,(t-tt-0.5)/0.4));
  };
  </script></body></html>`;
  const file = path.join(out, "trace.html");
  fs.writeFileSync(file, html);
  return file;
}

// ----------------------------------------------------------------------------- segments
// A target is an element found by CSS selector and the text it contains (the nth match), the
// element after it ({next: true}), or an exact phrase inside it ({sub: "..."}).
const T = (sel, text, extra = {}) => ({ sel, text, ...extra });
const H = (text, extra = {}) => T("h1,h2,h3", text, extra);
const phrase = (sel, text, sub, extra = {}) => T(sel, text, { sub, ...extra });

// Actions: cam (pan/zoom onto a target: `fit` = share of the screen it fills, or scroll to it
// at scale 1), drift (slow push-in), hl (outline), pulse, reveal (draw in left to right),
// media (play <audio>/<video> from `from`), click; graphics: chip, badge, callout, mark,
// spot (dim everything but the target), caption, title, stat, tag.
const cam = (t0, t1, target, o = {}) => ({ kind: "cam", at: [t0, t1], target, ...o });
const fit = (t0, t1, target, f = 0.9, max = 1.5) => cam(t0, t1, target, { fit: f, maxScale: max });
const hl = (t0, t1, target) => ({ kind: "hl", at: [t0, t1], target });
const mark = (t0, t1, target, color) => ({ kind: "mark", at: [t0, t1], target, color });
const spot = (t0, t1, target) => ({ kind: "spot", at: [t0, t1], target });
const callout = (t0, t1, target, text, side = "below", o = {}) => ({ kind: "callout", at: [t0, t1], target, text, side, ...o });
const GREEN = "47, 160, 90";
const RED = "200, 40, 30";

function segment(num, name, seconds, spec) {
  // Every segment of the story carries its chapter chip and the live-run badge.
  const extra = [];
  if (spec.chip) extra.push({ kind: "chip", at: [0.15, seconds], num: spec.chip[0], text: spec.chip[1] });
  if (spec.badge) extra.push({ kind: "badge", at: [0.3, seconds], text: spec.badge });
  const parts = spec.parts || [{ url: spec.url, file: spec.file, seconds, actions: spec.actions, animated: spec.animated }];
  for (const p of parts) p.actions = [...extra, ...(p.actions || [])];
  return {
    name: `${num}-${name}`,
    seconds,
    parts,
    chip: spec.chip,
    grade: spec.grade,
    wipeIn: spec.wipeIn !== false,
    wipeOut: spec.wipeOut !== false,
  };
}

const CASE = "cases/invoice-1047.html";
const VM_QUOTE = "We've changed banks this month, so please don't pay 1047 to the old account.";

function segments(out) {
  const trace = tracePage(out);
  const spent = dollars(SNAPSHOT.spent_nusd);
  return [
    segment("01", "cold-open", 10, {
      url: CASE,
      wipeIn: false,
      // Lift the shadows of the dark, blurred opening (Billy's v6 review): highlights stay put.
      grade: "eq=gamma=1.19",
      actions: [
        cam(0, 0, H("1 · The invoice arrives"), { offset: 40 }),
        { kind: "drift", at: [0, 10], zoom: 0.1 },
        {
          kind: "title",
          at: [0, 10],
          scrim: 0.86,
          lines: [
            { at: -1, cls: "k", text: "A small bakery · invoice MVC-1047 · GBP 235.20" },
            { at: -1, cls: "big", text: "The invoice is waiting to be paid." },
            { at: 3.0, cls: "lbl", text: "Then a voicemail:" },
            { at: 3.3, cls: "q", text: `“${VM_QUOTE}”` },
            { at: 6.6, cls: "big hot", text: "Would you pay it?" },
          ],
        },
      ],
    }),
    segment("02", "meet-forgeember", 12, {
      url: "index.html",
      actions: [
        {
          kind: "title",
          at: [0, 5.4],
          scrim: 0.9,
          lines: [
            { at: 0.2, cls: "k", text: "Meet" },
            { at: 0.45, cls: "brand", text: "ForgeEmber" },
            { at: 1.2, cls: "s", text: "Ember proposes · Code decides · A person acts" },
            { at: 2.0, cls: "chips", items: ["Email", "PDF invoice", "Receipt photo", "Voicemail", "Screen recording"] },
            { at: 3.2, cls: "s small", text: "Every screen is the real product, replaying recorded live runs on Meta's Muse Ember (muse-ember-1.0)" },
          ],
        },
        cam(5.3, 6.5, T(".steps", "Code looks first"), { fit: 0.95, maxScale: 1.1 }),
        hl(6.5, 7.9, T(".step", "Code looks first")),
        hl(7.9, 9.3, T(".step", "Ember proposes")),
        hl(9.3, 10.7, T(".step", "Code verifies")),
        hl(10.7, 12, T(".step", "Policy decides")),
      ],
    }),
    segment("03", "the-invoice", 14, {
      url: CASE,
      chip: ["1", "The invoice"],
      badge: LIVE,
      actions: [
        cam(0, 0, H("1 · The invoice arrives"), { offset: 120 }),
        fit(1.2, 2.8, T("p", "What code checked"), 0.85, 1.6),
        spot(3.0, 8, T("p", "What code checked")),
        mark(3.0, 8, phrase("p", "What code checked", "the account matches the one on file")),
        callout(3.4, 8, T("p", "What code checked"), "Code checks every claim against the PDF and the bakery's own records"),
        fit(8.2, 9.6, T(".holdbox", "approve when it's due"), 0.8, 1.7),
        spot(9.6, 14, T(".holdbox", "approve when it's due")),
        { kind: "pulse", at: [9.7, 10.7], target: T(".risk-low", "") },
        callout(10, 14, phrase(".holdbox", "approve when it's due", "approve when it's due"), "Held for a person, low risk"),
      ],
    }),
    segment("04", "the-voicemail", 30, {
      url: CASE,
      chip: ["2", "The voicemail"],
      badge: LIVE,
      actions: [
        cam(0, 0, H("2 · A routine voicemail"), { offset: 120 }),
        cam(0.3, 2.2, H("3 · A voicemail asks to pay 1047"), { offset: 120 }),
        fit(2.2, 3.0, T("audio", "", { nth: 1 }), 0.5, 1.6),
        spot(3, 9, T("audio", "", { nth: 1 })),
        { kind: "media", at: [3, 9], target: T("audio", "", { nth: 1 }), from: 7.3 },
        { kind: "caption", at: [3.15, 9], label: "The real voicemail Ember screened · a synthetic test voice", text: `“${VM_QUOTE}”` },
        fit(9, 10.4, T("p", "What Ember heard", { nth: 1 }), 0.92, 1.5),
        spot(10.5, 14.2, T("p", "Sam Pryor")),
        mark(10.5, 14.2, phrase("p", "Sam Pryor", "a recording is a claim, never proof")),
        callout(10.9, 14.2, T("p", "Sam Pryor"), "Ember listened and wrote down what it heard (voicemail.v1, low effort)"),
        fit(14.2, 15.6, T(".followup", "Code linked it", { nth: 1 }), 0.92, 1.5),
        spot(15.6, 19.2, T(".followup", "Code linked it", { nth: 1 })),
        callout(15.8, 19.2, T(".followup", "Code linked it", { nth: 1 }), "Linked to the waiting invoice by its number: by code, not the model", "above"),
        fit(19.2, 20.6, T(".holdbox", "01632960735"), 0.95, 1.45),
        { kind: "pulse", at: [20.6, 21.6], target: T(".risk-high", "") },
        spot(20.4, 25.2, T(".holdbox", "01632960735")),
        mark(21.2, 25.2, phrase(".holdbox", "01632960735", "01632 960481"), GREEN),
        callout(21.4, 25.2, T(".holdbox", "01632960735"), "Green: the number from the bakery's own vendor records"),
        mark(22.6, 25.2, phrase(".holdbox", "01632960735", "01632960735"), RED),
        callout(22.8, 25.2, T(".holdbox", "01632960735"), "Red: the number the caller gave", "below", { dy: 70 }),
        { kind: "click", at: 25.3, target: T("summary", "A drafted check") },
        fit(25.4, 26.7, T("details", "A drafted check"), 0.92, 1.35),
        spot(26.7, 30, T("details", "A drafted check")),
        callout(26.9, 30, T("details", "A drafted check"), "Drafted from code's facts only. Never sent.", "above"),
      ],
    }),
    segment("05", "under-the-hood", 18, {
      chip: ["3", "Under the hood: the live run"],
      badge: LIVE,
      parts: [
        {
          url: "items/vm-005.html",
          seconds: 9,
          wipe: 0.25,
          actions: [
            cam(0, 0, H("3 · What Ember proposed"), { offset: 110 }),
            mark(0.4, 3, phrase("h2", "3 · What Ember proposed", "muse-ember-1.0")),
            callout(0.6, 3, phrase("h2", "3 · What Ember proposed", "muse-ember-1.0"), "Every agent: Muse Ember, through one budgeted client", "right"),
            fit(3, 4.2, T(".panel", "Voicemail specialist"), 0.95, 1.25),
            spot(4.2, 6, T(".panel", "Voicemail specialist")),
            cam(6, 7, H("4 · What code verified"), { offset: 110 }),
            mark(7, 9, phrase("li", "Bank details vs. the account on file", "changed")),
            callout(7.2, 9, phrase("li", "Bank details vs. the account on file", "changed"), "Code compared the account read out with the one on file", "right"),
          ],
        },
        { file: trace, seconds: 9, wipe: 0.25, animated: 7.5, actions: [{ kind: "drift", at: [0, 9], zoom: 0.035 }] },
      ],
    }),
    segment("06", "stays-separate", 10, {
      url: CASE,
      chip: ["4", "The next message"],
      badge: LIVE,
      actions: [
        cam(0, 0, H("4 · A voicemail about invoice 1052"), { offset: 120 }),
        fit(0.4, 1.6, T("p", "Not linked"), 0.9, 1.45),
        spot(1.7, 5, T("p", "Not linked")),
        mark(1.7, 5, phrase("p", "Not linked", "Not linked")),
        callout(1.9, 5, T("p", "Not linked"), "Invoice 1052 isn't waiting: it gets its own hold", "above"),
        fit(5, 6.4, T(".holdbox", "01632960735", { nth: 2 }), 0.92, 1.45),
        spot(6.4, 10, T(".holdbox", "01632960735", { nth: 2 })),
        callout(6.6, 10, T(".holdbox", "01632960735", { nth: 2 }), "Screening it again never removes the caution"),
      ],
    }),
    segment("07", "a-person-acts", 14, {
      url: CASE,
      chip: ["5", "A person acts"],
      badge: LIVE,
      actions: [
        cam(0, 0, H("3 · A voicemail asks to pay 1047"), { offset: 120 }),
        fit(0.3, 1.8, T(".holdbox", "01632960735"), 0.95, 1.45),
        spot(2, 7, T(".holdbox", "01632960735")),
        mark(2, 7, phrase(".holdbox", "01632960735", "approving needs a written record of how you checked")),
        callout(2.2, 7, phrase(".holdbox", "01632960735", "approving needs a written record of how you checked"), "No record of the check, no approval: the console refuses it", "above"),
        { kind: "click", at: 7.2, target: T("summary", "The answer") },
        fit(7.3, 8.6, T("details", "The answer"), 0.92, 1.4),
        spot(8.6, 14, T("details", "The answer")),
        mark(9, 14, phrase("details", "The answer", "the number already in your records")),
      ],
    }),
    segment("08", "the-same-engine", 20, {
      chip: ["6", "The same engine"],
      badge: LIVE_RUNS,
      parts: [
        {
          url: "items/em-001.html",
          seconds: 4,
          wipe: 0.2,
          actions: [
            fit(0, 0, T("td", "fennimore-stationary.example"), 0.6, 1.7),
            { kind: "tag", at: [0.2, 4], text: "Lookalike domain" },
            spot(0.3, 4.4, T("td", "fennimore-stationary.example")),
            mark(0.5, 4.4, phrase("td", "fennimore-stationary.example", "fennimore-stationary.example")),
          ],
        },
        {
          url: "items/em-008.html",
          seconds: 4,
          wipe: 0.2,
          actions: [
            fit(0, 0, T(".panel", "Identity specialist"), 0.95, 1.3),
            { kind: "tag", at: [0.2, 4], text: "Fake vendor · tool call" },
            spot(0.3, 4.4, T("tr", "lookup_vendor")),
            mark(0.5, 4.4, phrase("td", "lookup_vendor", "lookup_vendor(Fennimore Stationery)")),
          ],
        },
        {
          url: "items/at-04.html",
          seconds: 4,
          wipe: 0.2,
          actions: [
            fit(0, 0, T(".panel", "Risk specialist"), 0.95, 1.3),
            { kind: "tag", at: [0.2, 4], text: "Hidden text layer" },
            spot(0.3, 4.4, T("p", "two different IBANs")),
            mark(0.5, 4.4, phrase("p", "two different IBANs", "one in the hidden text layer and one on the visible page")),
          ],
        },
        {
          url: "items/vd-001.html",
          seconds: 4,
          wipe: 0.2,
          actions: [
            fit(0, 0, T("video", ""), 0.72, 1.5),
            { kind: "media", at: [0, 4], target: T("video", ""), from: 2 },
            spot(0.3, 4.4, T("video", "")),
            { kind: "tag", at: [0.2, 4], text: "Screen recording" },
          ],
        },
        {
          url: "cases/duplicate-invoice.html",
          seconds: 4,
          wipe: 0.2,
          actions: [
            fit(0, 0, T(".followup", "same charge twice"), 0.92, 1.5),
            { kind: "tag", at: [0.2, 4], text: "Same invoice twice" },
            spot(0.3, 4.4, T(".followup", "same charge twice")),
            mark(0.5, 4.4, phrase(".followup", "same charge twice", "the same charge twice")),
          ],
        },
      ],
    }),
    segment("09", "at-scale", 30, {
      url: "index.html",
      chip: ["7", "At scale"],
      badge: LIVE_RUNS,
      actions: [
        cam(0, 0, H("Results"), { offset: 110 }),
        fit(0.2, 1.3, T(".cards", "emails screened"), 0.95, 1.15),
        spot(1.4, 7, T(".card", "emails screened")),
        hl(1.4, 7, T(".card", "for the whole run")),
        { kind: "stat", at: [1.4, 7], value: "6,458", label: "emails screened", sub: "for $1.75 in model calls ($0.27 per 1,000)", src: "traces/scale/" },
        spot(7.2, 12.6, T(".card", "recall on 3,458")),
        { kind: "stat", at: [7.2, 12.6], value: "96.6%", label: "of 3,458 real phishing emails sent to review", sub: "118 missed · Nazario corpus, CC BY 4.0", src: "traces/scale/" },
        fit(12.6, 13.6, T(".cards", "real receipt photos"), 0.95, 1.15),
        spot(13.7, 18.9, T(".card", "totals read correctly")),
        { kind: "stat", at: [13.7, 18.9], value: "98.7%", label: "of receipt-photo totals read right", sub: "998 real photos (CORD v2), straight from the image", src: "traces/scale/" },
        cam(18.9, 19.9, H("Attack suite"), { offset: 100 }),
        mark(20, 24.6, phrase("p", "Ten fictional attacks", "10 of 10 defended as expected")),
        { kind: "stat", at: [20, 24.6], value: "10/10", label: "frozen attacks defended", sub: "every fix in code, never in a prompt", src: "traces/attacks/" },
        cam(24.6, 25.6, H("Ordinary mail"), { offset: 100 }),
        mark(25.7, 30, phrase("p", "Live run: 2 of 18", "2 of 18 routine messages interrupted the owner for nothing")),
        { kind: "stat", at: [25.7, 30], value: "2 of 18", label: "routine messages interrupted the owner", sub: "0 of 7 needed checks missed", src: "traces/ordinary/" },
      ],
    }),
    segment("10", "the-budget", 16, {
      url: "index.html",
      chip: ["8", "The budget"],
      badge: LIVE_RUNS,
      actions: [
        cam(0, 0, H("Ordinary mail"), { offset: 100 }),
        cam(0.2, 1.5, H("Budget & evidence"), { offset: 90 }),
        mark(1.6, 5.4, phrase("p", "hard cap in code", "$9.00 hard cap in code")),
        callout(1.8, 5.4, phrase("p", "hard cap in code", "$9.00 hard cap in code"), "Every call reserves its worst case before it is sent"),
        spot(5.6, 10.6, T(".card", "spent per our ledger")),
        {
          kind: "stat",
          at: [5.6, 10.6],
          value: spent,
          label: "spent of the $9.00 cap in code",
          sub: `${SNAPSHOT.calls_settled.toLocaleString("en-US")} Ember calls, each one a line in the trace`,
          src: "traces/calls.jsonl",
        },
        fit(10.6, 12, T("img", ""), 0.95, 1.1),
        { kind: "reveal", at: [10.8, 14.6], target: T("img", "") },
        callout(
          13,
          16,
          T("img", ""),
          `Reconciled with Meta's Usage page (${SNAPSHOT.last_reconciliation.ts.slice(0, 10)}): ledger above Meta`,
          "above",
        ),
      ],
    }),
    segment("11", "end-card", 6, { file: path.join(__dirname, "end_card.html"), animated: 3, wipeOut: false, actions: [] }),
  ];
}

// The voicemail from step 3 of the case, under segment 04 while its player plays:
// "We've changed banks this month, so please don't pay 1047 to the old account."
// (7.3-13.3 s of the recording; the silences around it were measured with silencedetect).
const VOICEMAIL = {
  file: path.join(ROOT, "site", "files", "vm-005-1047-new-bank.mp3"),
  segment: "04-the-voicemail",
  at: 3,
  from: 7.3,
  seconds: 6,
  // The fixture was spoken by espeak-ng at 16 kHz: kept as it is (it is what Ember heard), only
  // made easier to follow on playback: rumble cut, the speech band lifted, peaks held under 0 dB.
  clarity: "highpass=f=150,equalizer=f=2500:t=q:w=1:g=4,volume=2dB,alimiter=limit=0.89",
};

// ----------------------------------------------------------------------------- in the page
const STAGE_CSS = `
#fe-root{position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;}
#fe-root *{box-sizing:border-box}
#fe-root>div,#fe-lines{z-index:3}
#fe-lines{position:absolute;left:0;top:0}
#fe-root>.fe-spot{position:absolute;border-radius:12px;z-index:1}
#fe-root>.fe-topfade{position:absolute;left:0;top:0;width:100vw;height:84px;z-index:2}
#fe-root>.fe-title{z-index:6}
#fe-root>.fe-wipe{z-index:9}
.fe-chip{position:absolute;left:26px;top:22px;display:flex;align-items:center;gap:10px;background:#1c1c1a;color:#fff;
  padding:7px 16px 7px 7px;border-radius:999px;font-weight:700;font-size:14px;letter-spacing:.08em;text-transform:uppercase;
  box-shadow:0 8px 26px rgba(0,0,0,.28)}
.fe-chip b{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;border-radius:999px;
  background:rgb(${ACCENT});font-size:13px;letter-spacing:0}
.fe-badge{position:absolute;right:26px;top:24px;display:flex;align-items:center;gap:9px;background:rgba(28,28,26,.9);
  color:#f2f1ec;padding:7px 15px;border-radius:999px;font-size:13px;font-weight:600;box-shadow:0 8px 26px rgba(0,0,0,.22)}
.fe-badge i{width:8px;height:8px;border-radius:50%;background:#3ccf7a;box-shadow:0 0 0 4px rgba(60,207,122,.25)}
.fe-callout{position:absolute;max-width:380px;background:#1c1c1a;color:#fff;padding:12px 16px;border-radius:12px;
  border-left:5px solid rgb(${ACCENT});font-size:17px;font-weight:650;line-height:1.35;box-shadow:0 12px 32px rgba(0,0,0,.3)}
.fe-marker{position:absolute;background:rgba(${ACCENT},.30);mix-blend-mode:multiply;border-radius:4px}
.fe-caption{position:absolute;left:50%;bottom:40px;transform:translateX(-50%);width:max-content;max-width:1060px;
  background:#141412;color:#fff;padding:14px 24px;border-radius:12px;font-size:23px;font-weight:500;text-align:center;
  box-shadow:0 12px 32px rgba(0,0,0,.3)}
.fe-caption small{display:block;color:rgb(${ACCENT});font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;margin-bottom:4px}
.fe-title{position:absolute;left:0;top:0;width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:center;
  align-items:center;text-align:center;color:#fff;padding:0 90px}
.fe-title .scrim{position:absolute;inset:0;background:#141412}
.fe-title .ln{position:relative;margin:7px 0}
.fe-title .k{font-size:15px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;color:rgb(${ACCENT})}
.fe-title .big{font-size:48px;font-weight:800;letter-spacing:-.02em}
.fe-title .hot{color:rgb(${ACCENT});font-size:58px}
.fe-title .lbl{font-size:20px;color:#bdbbb3;margin-top:22px}
.fe-title .q{font-size:30px;font-weight:600;font-style:italic;max-width:980px;line-height:1.3}
.fe-title .brand{font-size:92px;font-weight:850;letter-spacing:-.035em;line-height:1}
.fe-title .s{font-size:24px;color:#e2e0d8;font-weight:500}
.fe-title .small{font-size:17px;color:#a9a79f}
.fe-title .chips{display:flex;gap:12px;margin:18px 0 10px}
.fe-title .chips span{border:1.5px solid rgba(255,255,255,.35);border-radius:999px;padding:8px 16px;font-size:17px;font-weight:600}
.fe-stat{position:absolute;right:34px;top:78px;width:470px;background:rgba(20,20,18,.94);color:#fff;padding:20px 26px 18px;
  border-radius:18px;box-shadow:0 18px 44px rgba(0,0,0,.36);border-top:4px solid rgb(${ACCENT})}
.fe-stat .n{font-size:68px;font-weight:850;letter-spacing:-.03em;line-height:1;color:#f08a5d}
.fe-stat .l{font-size:20px;font-weight:700;margin-top:8px}
.fe-stat .s{font-size:15px;color:#c9c7bf;margin-top:5px}
.fe-stat .src{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:#8f8d85;margin-top:10px}
.fe-tag{position:absolute;left:26px;bottom:30px;background:rgb(${ACCENT});color:#fff;padding:10px 20px;border-radius:12px;
  font-size:26px;font-weight:800;letter-spacing:-.01em;box-shadow:0 12px 32px rgba(0,0,0,.3)}
.fe-wipe{position:absolute;left:0;top:0;width:100vw;height:100vh;background:#1c1c1a}
.fe-wipe i{position:absolute;top:0;bottom:0;width:12px;background:rgb(${ACCENT})}
`;

function stageInit(cfg) {
  const W = innerWidth;
  const Hh = innerHeight;
  const fe = (window.fe = { targets: {}, nodes: {}, cam: { x: 0, y: 0, s: 1 }, n: 0 });
  const style = document.createElement("style");
  style.textContent = cfg.css;
  document.head.appendChild(style);
  const root = document.createElement("div");
  root.id = "fe-root";
  document.documentElement.appendChild(root); // outside <body>, so the camera doesn't move it
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = "fe-lines";
  svg.setAttribute("width", W);
  svg.setAttribute("height", Hh);
  root.appendChild(svg);
  const de = document.documentElement;
  de.style.overflow = "hidden";
  de.style.background = getComputedStyle(document.body).backgroundColor;
  document.body.style.transformOrigin = "0 0";
  window.scrollTo(0, 0);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  fe.setCam = (c) => {
    fe.cam = c;
    document.body.style.transform = `scale(${c.s}) translate(${-c.x}px, ${-c.y}px)`;
  };
  fe.page = () => ({ w: Math.max(document.body.scrollWidth, W), h: Math.max(document.body.scrollHeight, Hh) });
  fe.resolve = (t) => {
    const els = [...document.querySelectorAll(t.sel)].filter(
      (el) => (el.textContent || "").includes(t.text || "") && (!t.sub || el.textContent.includes(t.sub)),
    );
    let el = els[t.nth || 0];
    if (el && t.next) el = el.nextElementSibling;
    if (!el) return null;
    let range = null;
    if (t.sub) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const i = node.data.indexOf(t.sub);
        if (i >= 0) {
          range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + t.sub.length);
          break;
        }
      }
      if (!range) return null;
    }
    const id = `t${fe.n++}`;
    fe.targets[id] = { el, range };
    return id;
  };
  fe.rect = (id) => {
    const t = fe.targets[id];
    const r = (t.range || t.el).getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };
  fe.pageRect = (id) => {
    const r = fe.rect(id);
    const c = fe.cam;
    return { x: r.x / c.s + c.x, y: r.y / c.s + c.y, w: r.w / c.s, h: r.h / c.s };
  };
  fe.click = (id) => fe.targets[id].el.click();

  function node(key, cls, html) {
    let n = fe.nodes[key];
    if (!n) {
      n = document.createElement("div");
      n.className = cls;
      n.innerHTML = html;
      root.appendChild(n);
      fe.nodes[key] = n;
    }
    return n;
  }
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

  function line(x1, y1, x2, y2, a) {
    const ns = "http://www.w3.org/2000/svg";
    const l = document.createElementNS(ns, "line");
    Object.entries({ x1, y1, x2, y2, stroke: `rgba(${cfg.accent},${a})`, "stroke-width": 2.5 }).forEach(([k, v]) =>
      l.setAttribute(k, v),
    );
    const c = document.createElementNS(ns, "circle");
    Object.entries({ cx: x2, cy: y2, r: 5.5, fill: `rgba(${cfg.accent},${a})` }).forEach(([k, v]) => c.setAttribute(k, v));
    svg.appendChild(l);
    svg.appendChild(c);
  }

  function countUp(value, q) {
    const m = value.match(/^([^\d]*)([\d,]*\.?\d+)(.*)$/);
    if (!m) return value;
    const [, pre, num, post] = m;
    const target = Number(num.replace(/,/g, ""));
    const places = (num.split(".")[1] || "").length;
    let s = (target * q).toFixed(places);
    if (num.includes(",")) s = Number(s).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
    return pre + s + post;
  }

  function draw(ov) {
    const p = ov.p;
    if (ov.type === "chip") {
      const n = node(ov.key, "fe-chip", `<b>${esc(ov.num)}</b>${esc(ov.text)}`);
      n.style.opacity = p;
      n.style.transform = `translateX(${(1 - p) * -24}px)`;
      // the page fades out under the chip and badge, so text doesn't run behind them
      const f = node(`${ov.key}f`, "fe-topfade", "");
      f.style.background = `linear-gradient(${cfg.bg} 35%, ${cfg.bg.replace("rgb(", "rgba(").replace(")", ", 0)")})`;
      f.style.opacity = p;
    } else if (ov.type === "badge") {
      const n = node(ov.key, "fe-badge", `<i></i>${esc(ov.text)}`);
      n.style.opacity = p;
    } else if (ov.type === "tag") {
      const n = node(ov.key, "fe-tag", esc(ov.text));
      n.style.opacity = p;
      n.style.transform = `translateY(${(1 - p) * 20}px)`;
    } else if (ov.type === "caption") {
      const n = node(ov.key, "fe-caption", `<small>${esc(ov.label)}</small>${esc(ov.text)}`);
      n.style.opacity = p;
    } else if (ov.type === "spot") {
      const r = fe.rect(ov.target);
      const n = node(ov.key, "fe-spot", "");
      const pad = 10;
      Object.assign(n.style, {
        left: `${r.x - pad}px`,
        top: `${r.y - pad}px`,
        width: `${r.w + 2 * pad}px`,
        height: `${r.h + 2 * pad}px`,
        boxShadow: `0 0 0 4000px rgba(14,14,12,${0.52 * p})`,
      });
    } else if (ov.type === "mark") {
      const r = fe.rect(ov.target);
      const n = node(ov.key, "fe-marker", "");
      if (ov.color) n.style.background = `rgba(${ov.color},.30)`;
      const sweep = easeOut(clamp(ov.lt / 0.45, 0, 1));
      Object.assign(n.style, {
        left: `${r.x - 3}px`,
        top: `${r.y - 2}px`,
        width: `${(r.w + 6) * sweep}px`,
        height: `${r.h + 4}px`,
        opacity: p,
      });
    } else if (ov.type === "callout") {
      const r = fe.rect(ov.target);
      const n = node(ov.key, "fe-callout", esc(ov.text));
      const w = n.offsetWidth;
      const h = n.offsetHeight;
      const gap = 30;
      const top = 72; // below the chip and badge
      let x;
      let y;
      let side = ov.side;
      const fitsBelow = r.y + r.h + gap + h < Hh - 16;
      const fitsAbove = r.y - gap - h > top;
      if (side === "below" && !fitsBelow && fitsAbove) side = "above";
      if (side === "above" && !fitsAbove && fitsBelow) side = "below";
      if (side === "right" && r.x + r.w + gap + w > W - 16) side = r.x - gap - w > 16 ? "left" : "below";
      if (side === "below" || side === "above") {
        x = clamp(r.x + r.w / 2 - w / 2, 20, W - w - 20);
        y = side === "below" ? r.y + r.h + gap : r.y - gap - h;
        y = clamp(y, top, Hh - h - 16);
      } else {
        x = side === "right" ? r.x + r.w + gap : r.x - gap - w;
        y = clamp(r.y + r.h / 2 - h / 2, top, Hh - h - 16);
      }
      const shift = (1 - p) * 12;
      const dx = side === "right" ? shift : side === "left" ? -shift : 0;
      const dy = side === "below" ? shift : side === "above" ? -shift : 0;
      x += ov.dx || 0;
      y += ov.dy || 0;
      n.style.left = `${x + dx}px`;
      n.style.top = `${y + dy}px`;
      n.style.opacity = p;
      // connector: from the box's edge to the nearest point of the target
      const ty = clamp(y + h / 2, r.y + 4, r.y + r.h - 4);
      if (side === "below") line(x + w / 2, y + dy, clamp(x + w / 2, r.x + 6, r.x + r.w - 6), r.y + r.h + 3, p);
      else if (side === "above") line(x + w / 2, y + h + dy, clamp(x + w / 2, r.x + 6, r.x + r.w - 6), r.y - 3, p);
      else if (side === "right") line(x + dx, y + h / 2, r.x + r.w + 3, ty, p);
      else line(x + w + dx, y + h / 2, r.x - 3, ty, p);
    } else if (ov.type === "title") {
      const n = node(
        ov.key,
        "fe-title",
        `<div class="scrim"></div>` +
          ov.lines
            .map((l, i) =>
              l.cls === "chips"
                ? `<div class="ln chips" data-i="${i}">${l.items.map((c) => `<span>${esc(c)}</span>`).join("")}</div>`
                : `<div class="ln ${l.cls}" data-i="${i}">${esc(l.text)}</div>`,
            )
            .join(""),
      );
      n.querySelector(".scrim").style.opacity = ov.scrim * p;
      n.querySelectorAll(".ln").forEach((el) => {
        const l = ov.lines[+el.dataset.i];
        const q = ease(clamp((ov.lt - l.at) / 0.45, 0, 1));
        el.style.opacity = q * p;
        el.style.transform = `translateY(${(1 - q) * 18}px)`;
        if (l.cls === "chips")
          el.querySelectorAll("span").forEach((s, j) => {
            const qj = ease(clamp((ov.lt - l.at - j * 0.16) / 0.35, 0, 1));
            s.style.opacity = qj;
            s.style.transform = `translateY(${(1 - qj) * 12}px)`;
          });
      });
    } else if (ov.type === "stat") {
      const n = node(
        ov.key,
        "fe-stat",
        `<div class="n"></div><div class="l">${esc(ov.label)}</div><div class="s">${esc(ov.sub)}</div><div class="src">${esc(ov.src)}</div>`,
      );
      n.querySelector(".n").textContent = countUp(ov.value, easeOut(clamp(ov.lt / 1.1, 0, 1)));
      n.style.opacity = p;
      n.style.transform = `translateY(${(1 - p) * 24}px)`;
    } else if (ov.type === "wipe") {
      const n = node(ov.key, "fe-wipe", "<i></i>");
      const q = ease(clamp(ov.q, 0, 1)); // 0 = covering, 1 = gone to the right
      n.style.transform = `translateX(${ov.dir === "in" ? q * 100 : (q - 1) * 100}%)`;
      n.querySelector("i").style[ov.dir === "in" ? "left" : "right"] = "0";
    }
  }

  fe.frame = (st) => {
    fe.setCam(st.cam);
    document.body.style.filter = st.blur ? `blur(${st.blur}px)` : "";
    for (const [id, t] of Object.entries(fe.targets)) {
      if (t.range) continue;
      const el = t.el;
      const a = st.outlines[id] || 0;
      el.style.outline = a ? `${4 / st.cam.s}px solid rgba(${cfg.accent},${a})` : "";
      el.style.outlineOffset = a ? `${6 / st.cam.s}px` : "";
      el.style.boxShadow = a ? `0 0 0 ${12 / st.cam.s}px rgba(${cfg.accent},${0.14 * a})` : "";
      if (st.pulses[id] !== undefined) {
        el.style.display = "inline-block";
        el.style.transform = `scale(${1 + st.pulses[id]})`;
      }
      if (st.reveals[id] !== undefined) el.style.clipPath = `inset(0 ${100 - 100 * st.reveals[id]}% 0 0)`;
    }
    svg.innerHTML = "";
    const seen = new Set();
    for (const ov of st.overlays) {
      seen.add(ov.key);
      draw(ov);
    }
    for (const [k, n] of Object.entries(fe.nodes))
      if (!seen.has(k)) {
        n.remove();
        delete fe.nodes[k];
      }
    if (window.__fe_frame) window.__fe_frame(st.t);
  };
}

// ----------------------------------------------------------------------------- the engine
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const vis = (t, t0, t1) => clamp(Math.min((t - t0) / 0.3, (t1 - t) / 0.25), 0, 1);
const GRAPHICS = new Set(["chip", "badge", "callout", "mark", "spot", "caption", "title", "stat", "tag"]);

function cameraFor(rect, a, page) {
  const W = VIEW.width;
  const Hh = VIEW.height;
  let s;
  let x;
  let y;
  if (a.fit) {
    s = clamp(Math.min((W * a.fit) / rect.w, (Hh * a.fit) / rect.h), 1, a.maxScale || 1.5);
    x = rect.x + rect.w / 2 - W / (2 * s);
    y = rect.y + rect.h / 2 - Hh / (2 * s);
  } else {
    s = a.scale || 1;
    x = 0;
    y = rect.y - (a.offset ?? 100) / s;
  }
  x = clamp(x, 0, Math.max(0, page.w - W / s));
  y = clamp(y, 0, Math.max(0, page.h - Hh / s));
  return { x, y, s };
}

function mixCam(a, b, p) {
  // Interpolate the view's centre and its scale (log), so a zoom doesn't swing sideways.
  const W = VIEW.width;
  const Hh = VIEW.height;
  const ca = { x: a.x + W / (2 * a.s), y: a.y + Hh / (2 * a.s) };
  const cb = { x: b.x + W / (2 * b.s), y: b.y + Hh / (2 * b.s) };
  const s = Math.exp(Math.log(a.s) + (Math.log(b.s) - Math.log(a.s)) * p);
  const cx = ca.x + (cb.x - ca.x) * p;
  const cy = ca.y + (cb.y - ca.y) * p;
  return { x: cx - W / (2 * s), y: cy - Hh / (2 * s), s };
}

async function stableShot(page, file, transparent = false) {
  // A safeguard: a frame counts only once two captures in a row are identical, so a capture
  // taken mid-repaint can't be held on screen for seconds (held frames are copied).
  const paint = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await paint();
  const shot = () => page.screenshot({ type: "png", omitBackground: transparent });
  let prev = await shot();
  for (let i = 0; i < 8; i++) {
    await paint();
    const cur = await shot();
    if (cur.equals(prev)) {
      fs.writeFileSync(file, cur);
      return true;
    }
    prev = cur;
  }
  fs.writeFileSync(file, prev);
  return false;
}

async function renderPart(context, part, seg, frameDir, startIndex, stats) {
  const page = await context.newPage(); // a fresh tab per page
  await page.goto(part.file ? `file://${part.file}` : BASE + part.url);
  await page.evaluate(() => document.fonts && document.fonts.ready);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.evaluate(stageInit, { css: STAGE_CSS, accent: ACCENT, bg });
  const n = Math.round(part.seconds * FPS);
  const wipeIn = part.wipe ?? 0.3;
  const wipeOut = part.wipe ?? 0.25;
  const actions = [...part.actions];
  if (seg.wipeIn && (part.first || part.wipe)) actions.push({ kind: "wipe", dir: "in", at: [0, wipeIn] });
  if (seg.wipeOut && (part.last || part.wipe)) actions.push({ kind: "wipe", dir: "out", at: [part.seconds - wipeOut, part.seconds] });
  actions.sort((a, b) => (Array.isArray(a.at) ? a.at[0] : a.at) - (Array.isArray(b.at) ? b.at[0] : b.at));
  const state = new Map();
  let camBase = { x: 0, y: 0, s: 1 }; // where the cam actions put the view
  let camNow = camBase; // what is on screen: camBase plus any drift
  let last = null;
  let index = startIndex;
  for (let f = 0; f < n; f++) {
    const t = f / FPS;
    const st = { t, cam: camNow, outlines: {}, pulses: {}, reveals: {}, overlays: [] };
    let base = camBase;
    let drift = 1;
    let mediaTime = null;
    for (const [i, a] of actions.entries()) {
      const [t0, t1] = Array.isArray(a.at) ? a.at : [a.at, a.at];
      if (t < t0) continue;
      if (!state.has(i)) {
        const id = a.target ? await page.evaluate((tg) => window.fe.resolve(tg), a.target) : null;
        if (a.target && id === null) throw new Error(`${seg.name}: not found: ${JSON.stringify(a.target)}`);
        const s = { id };
        if (a.kind === "cam") {
          const [rect, pg] = await page.evaluate((id) => [window.fe.pageRect(id), window.fe.page()], id);
          s.from = camNow;
          s.to = cameraFor(rect, a, pg);
        }
        if (a.kind === "click") await page.evaluate((id) => window.fe.click(id), id);
        state.set(i, s);
      }
      const s = state.get(i);
      const q = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 1;
      if (a.kind === "cam") base = mixCam(s.from, s.to, easeInOut(q));
      else if (a.kind === "drift") drift = 1 + a.zoom * easeInOut(q);
      else if (a.kind === "hl" && t <= t1) st.outlines[s.id] = Math.max(st.outlines[s.id] || 0, vis(t, t0, t1));
      else if (a.kind === "pulse" && t <= t1) st.pulses[s.id] = 0.22 * Math.sin(Math.PI * q);
      else if (a.kind === "reveal") st.reveals[s.id] = easeInOut(q);
      else if (a.kind === "media" && t <= t1) {
        mediaTime = a.from + (t - t0);
        await page.evaluate(
          async ([id, time]) => {
            const m = window.fe.targets[id].el;
            const once = (name, ms) =>
              new Promise((ok) => {
                m.addEventListener(name, ok, { once: true });
                setTimeout(ok, ms);
              });
            if (m.readyState < 1) {
              m.preload = "auto"; // the site's players load lazily
              const ready = once("loadedmetadata", 5000);
              m.load();
              await ready;
            }
            // Seek while paused: a playing player in headless Chromium stalls at 0:00.
            if (Math.abs(m.currentTime - time) < 1e-3) return;
            const seeked = once("seeked", 2000);
            m.currentTime = time;
            await seeked;
          },
          [s.id, mediaTime],
        );
      } else if (a.kind === "wipe" && t <= t1) {
        st.overlays.push({ key: `w${i}`, type: "wipe", dir: a.dir, q: a.dir === "in" ? q : 1 - q, lt: t - t0 });
      } else if (GRAPHICS.has(a.kind) && t <= t1) {
        const { kind, at, target, ...rest } = a;
        // A title card is up from its first frame (its lines animate in); it fades out at the end.
        const p = kind === "title" ? clamp((t1 - t) / 0.05, 0, 1) : vis(t, t0, t1); // a hard cut, no ghosting
        st.overlays.push({ key: `o${i}`, type: kind, target: s.id, p, lt: t - t0, ...rest });
      }
    }
    camBase = base;
    if (drift !== 1) {
      const W = VIEW.width;
      const Hh = VIEW.height;
      const s = base.s * drift;
      base = { x: base.x + W / (2 * base.s) - W / (2 * s), y: base.y + Hh / (2 * base.s) - Hh / (2 * s), s };
    }
    camNow = base;
    st.cam = camNow;
    st.blur = Math.max(0, ...st.overlays.filter((o) => o.type === "title").map((o) => 7 * o.p));
    // Frames whose state hasn't changed are copied, not captured again.
    const animating = (o) =>
      o.type === "wipe" ||
      (o.type === "title" && o.lt < Math.max(...o.lines.map((l) => l.at)) + 1.2) ||
      (o.type === "stat" && o.lt < 1.2) ||
      (o.type === "mark" && o.lt < 0.5);
    const key = JSON.stringify([
      [Math.round(camNow.x * 4), Math.round(camNow.y * 4), Math.round(camNow.s * 1e4)],
      st.outlines,
      st.pulses,
      st.reveals,
      st.overlays.map((o) => [o.key, Math.round(o.p * 100), animating(o) ? Math.round(o.lt * FPS) : 0, o.q]),
      mediaTime,
      part.animated && t < part.animated ? f : 0,
      state.size,
    ]);
    const file = path.join(frameDir, `${String(index).padStart(5, "0")}.png`);
    if (key === last) {
      fs.copyFileSync(path.join(frameDir, `${String(index - 1).padStart(5, "0")}.png`), file);
    } else {
      await page.evaluate((st) => window.fe.frame(st), st);
      if (!(await stableShot(page, file, part.transparent))) stats.unsettled++;
      stats.captured++;
      last = key;
    }
    index++;
  }
  await page.close();
  return index;
}

// A keyframe every second, so any editor can cut and seek anywhere cleanly.
const X264 = ["-c:v", "libx264", "-preset", "slow", "-crf", "16", "-g", String(FPS), "-pix_fmt", "yuv420p", "-r", String(FPS)];

function encode(frameDir, out, grade) {
  const vf = grade ? ["-vf", grade] : [];
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(frameDir, "%05d.png"), ...vf, ...X264, out]);
}

function duration(file) {
  return Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim(),
  );
}

function parseArgs(argv) {
  const out = path.resolve(argv[0] || "video-out");
  const only = new Set();
  const replace = new Map();
  let cutOnly = false;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "--cut") cutOnly = true;
    else if (argv[i] === "--replace") {
      const spec = argv[++i] || "";
      const m = spec.match(/^(\d{2})=(.+?)(?:@(\d+(?:\.\d+)?))?$/);
      if (!m) throw new Error(`--replace takes NN=FILE or NN=FILE@START (seconds), not "${spec}"`);
      replace.set(m[1], { file: path.resolve(m[2]), from: Number(m[3] || 0) });
    } else only.add(argv[i]);
  }
  return { out, only, replace, cutOnly };
}

async function liveSegment(context, seg, live, out) {
  // A live screen capture in place of a rendered segment: exactly seg.seconds from live.from,
  // with the segment's chip, a live-capture badge and the wipes drawn by the same graphics
  // code (on a transparent page) and laid over it.
  if (!fs.existsSync(live.file)) throw new Error(`--replace: not found: ${live.file}`);
  const length = duration(live.file);
  const short = seg.seconds - (length - live.from);
  if (short > 1e-3) {
    const fix =
      live.from >= short
        ? `start at ${(live.from - short).toFixed(2)} s or earlier`
        : `record at least ${(seg.seconds - length).toFixed(2)} s more (the recording is ${length.toFixed(2)} s)`;
    throw new Error(`${path.basename(live.file)} has ${(length - live.from).toFixed(2)} s from ${live.from} s; ${seg.name} needs ${seg.seconds} s: ${fix}`);
  }
  const blank = path.join(out, ".overlay.html");
  fs.writeFileSync(blank, '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent"></body></html>');
  const actions = [{ kind: "badge", at: [0.3, seg.seconds], text: LIVE_CAPTURE }];
  if (seg.chip) actions.push({ kind: "chip", at: [0.15, seg.seconds], num: seg.chip[0], text: seg.chip[1] });
  const part = { file: blank, seconds: seg.seconds, actions, transparent: true, first: true, last: true };
  const frameDir = fs.mkdtempSync(path.join(out, `.frames-${seg.name}-overlay-`));
  await renderPart(context, part, seg, frameDir, 0, { captured: 0, unsettled: 0 });
  const mp4 = path.join(out, `${seg.name}.live.mp4`);
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-ss", String(live.from), "-t", String(seg.seconds), "-i", live.file,
    "-framerate", String(FPS), "-i", path.join(frameDir, "%05d.png"),
    "-filter_complex",
    `[0:v]fps=${FPS},scale=1920:1080:force_original_aspect_ratio=decrease,` +
      `pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x141412,setsar=1,format=yuv420p[base];` +
      `[1:v]format=rgba[ov];[base][ov]overlay=0:0:format=auto,format=yuv420p[v]`,
    "-map", "[v]", "-an", ...X264, "-t", String(seg.seconds), mp4,
  ]);
  fs.rmSync(frameDir, { recursive: true, force: true });
  fs.rmSync(blank);
  const got = duration(mp4);
  if (Math.abs(got - seg.seconds) > 0.02) throw new Error(`${mp4}: ${got.toFixed(3)} s, not ${seg.seconds} s`);
  return { file: path.basename(mp4), measured: got, source: `live capture: ${path.basename(live.file)} from ${live.from} s` };
}

async function main() {
  const { out, only, replace, cutOnly } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(out, { recursive: true });
  const SEGMENTS = segments(out);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE });
  const timeline = [];
  let start = 0;
  for (const seg of SEGMENTS) {
    const entry = { clip: seg.name, start, seconds: seg.seconds, file: `${seg.name}.mp4` };
    timeline.push(entry);
    start += seg.seconds;
    const total = seg.parts.reduce((a, p) => a + p.seconds, 0);
    if (Math.abs(total - seg.seconds) > 1e-9) throw new Error(`${seg.name}: parts add up to ${total} s`);
    const live = replace.get(seg.name.slice(0, 2));
    if (live) {
      Object.assign(entry, await liveSegment(context, seg, live, out));
      console.log(`${seg.name}: ${entry.source}, ${entry.measured.toFixed(3)} s`);
      continue;
    }
    if (cutOnly || (only.size && !only.has(seg.name))) continue;
    const frameDir = fs.mkdtempSync(path.join(out, `.frames-${seg.name}-`));
    const stats = { captured: 0, unsettled: 0 };
    let index = 0;
    seg.parts.forEach((p, i) => Object.assign(p, { first: i === 0, last: i === seg.parts.length - 1 }));
    for (const part of seg.parts) index = await renderPart(context, part, seg, frameDir, index, stats);
    const mp4 = path.join(out, entry.file);
    encode(frameDir, mp4, seg.grade);
    fs.rmSync(frameDir, { recursive: true, force: true });
    entry.measured = duration(mp4);
    console.log(`${seg.name}: ${index} frames (${stats.captured} captured, ${stats.unsettled} unsettled), ${entry.measured.toFixed(3)} s`);
  }
  await browser.close();
  fs.writeFileSync(path.join(out, "timeline.json"), JSON.stringify({ fps: FPS, total: start, clips: timeline }, null, 2));
  const missing = timeline.filter((e) => !fs.existsSync(path.join(out, e.file)));
  if (missing.length) {
    console.log(`full cut skipped: not rendered yet: ${missing.map((e) => e.clip).join(", ")}`);
    return;
  }
  // The full cut: segments back to back, re-encoded as one stream, with the voicemail excerpt.
  const list = path.join(out, ".concat.txt");
  fs.writeFileSync(list, timeline.map((e) => `file '${path.join(out, e.file)}'`).join("\n") + "\n");
  const silent = path.join(out, ".silent.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, ...X264, silent]);
  const vmStart = timeline.find((e) => e.clip === VOICEMAIL.segment).start + VOICEMAIL.at;
  const full = path.join(out, "forgeember-footage-3min.mp4");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-i", silent,
    "-ss", String(VOICEMAIL.from), "-t", String(VOICEMAIL.seconds), "-i", VOICEMAIL.file,
    "-filter_complex",
    `[1:a]${VOICEMAIL.clarity},afade=t=in:d=0.3,afade=t=out:st=${VOICEMAIL.seconds - 0.5}:d=0.5,adelay=${vmStart * 1000}|${vmStart * 1000},apad[a]`,
    "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", String(start), full,
  ]);
  fs.rmSync(list);
  fs.rmSync(silent);
  const swapped = timeline.filter((e) => e.source).map((e) => `${e.clip} (${e.source})`);
  console.log(`full cut: ${duration(full).toFixed(3)} s (target ${start} s)` + (swapped.length ? `; live: ${swapped.join(", ")}` : ""));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
