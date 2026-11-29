// Render the demo video's footage from the replay site: real pages, frame by frame.
//
//   python3 -m http.server 8765 --bind 127.0.0.1 --directory site &   # the committed site/
//   node scripts/video/render_clips.js OUT_DIR [clip ...]              # all clips, or some
//
// Every frame is a screenshot of the replay site (built from recorded live runs, no model
// calls) at an exact time, so each clip lasts exactly its length at 30 fps and the full cut
// is exactly 3:00. Motion is scrolling, highlighting, opening a section and the recorded
// screen-capture video playing inside its decision trail. Nothing is drawn that isn't on the
// page, except the outline that points at what the narration is about, and the end card.
//
// Needs Node with Playwright and Chromium, and ffmpeg. Writes OUT_DIR/<clip>.mp4 (1920x1080,
// H.264), OUT_DIR/forgeember-footage-3min.mp4 (all clips plus the vm-005 voicemail excerpt)
// and OUT_DIR/timeline.json.

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const FPS = 30;
const VIEW = { width: 1280, height: 720 };
const SCALE = 1.5; // 1920x1080 frames, text rendered at high DPI
const BASE = process.env.SITE_URL || "http://127.0.0.1:8765/";
const ROOT = path.resolve(__dirname, "..", "..");
const ACCENT = "214, 92, 22";

// A target is an element found by CSS selector and the text it contains (the nth match), or
// the element after it ({next: true}). Scroll targets put the element `offset` px below the top.
const T = (sel, text, extra = {}) => ({ sel, text, ...extra });
const heading = (text, extra = {}) => T("h1,h2,h3", text, extra);

// Times are seconds from the clip's start. Kinds: scroll (to a target, or `by` px), highlight
// (outline a target), click (once), media (play an <audio> or <video> from `from` seconds).
const CLIPS = [
  {
    name: "01-hook",
    seconds: 12,
    url: "cases/invoice-1047.html",
    actions: [
      { kind: "scroll", at: [0, 12], by: 70 },
      { kind: "highlight", at: [3.5, 12], target: T(".ask", "Before you scroll") },
    ],
  },
  {
    name: "02-what-it-is",
    seconds: 15,
    url: "index.html",
    actions: [
      { kind: "highlight", at: [0.8, 5.5], target: T("p", "Ember proposes; code decides") },
      { kind: "scroll", at: [5.5, 8], target: heading("How it works") },
      { kind: "highlight", at: [8.3, 15], target: T(".steps", "Code looks first") },
    ],
  },
  {
    name: "03-invoice-arrives",
    seconds: 15,
    url: "cases/invoice-1047.html",
    actions: [
      { kind: "scroll", at: [0, 2.5], target: heading("1 · The invoice arrives") },
      { kind: "highlight", at: [3, 8.5], target: T("p", "What code checked") },
      { kind: "highlight", at: [9, 15], target: T(".holdbox", "approve when it's due") },
    ],
  },
  {
    name: "04-the-voicemail",
    seconds: 30,
    url: "cases/invoice-1047.html",
    actions: [
      { kind: "scroll", at: [0, 2.5], target: heading("3 · A voicemail asks to pay 1047") },
      { kind: "highlight", at: [3, 9], target: T("audio", "", { nth: 1 }) },
      { kind: "media", at: [3, 9], target: T("audio", "", { nth: 1 }), from: 7.3 },
      { kind: "highlight", at: [9.5, 15], target: T("p", "What Ember heard", { nth: 1 }) },
      { kind: "scroll", at: [14, 16], target: T(".followup", "Code linked it", { nth: 1, offset: 200 }) },
      { kind: "highlight", at: [15.5, 20.5], target: T(".followup", "Code linked it", { nth: 1 }) },
      { kind: "highlight", at: [21, 26], target: T(".holdbox", "01632960735") },
      { kind: "click", at: 26, target: T("summary", "A drafted check") },
      { kind: "scroll", at: [26.2, 28], by: 230 },
      { kind: "highlight", at: [26.5, 30], target: T("details", "A drafted check") },
    ],
  },
  {
    name: "05-stays-separate",
    seconds: 12,
    url: "cases/invoice-1047.html",
    actions: [
      { kind: "scroll", at: [0, 2], target: heading("4 · A voicemail about invoice 1052") },
      { kind: "highlight", at: [2.3, 6.3], target: T("p", "Not linked") },
      { kind: "scroll", at: [6.3, 8.3], target: heading("5 · The same invoice is screened again") },
      { kind: "highlight", at: [8.5, 12], target: T(".holdbox", "01632960735", { nth: 2 }) },
    ],
  },
  {
    name: "06-the-answer",
    seconds: 18,
    url: "cases/invoice-1047.html",
    actions: [
      { kind: "scroll", at: [0, 2.5], target: T("summary", "The answer", { offset: 260 }) },
      { kind: "click", at: 3, target: T("summary", "The answer") },
      { kind: "highlight", at: [3.3, 18], target: T("details", "The answer") },
    ],
  },
  {
    name: "07-the-same-engine",
    seconds: 25,
    parts: [
      {
        url: "items/em-001.html",
        seconds: 5,
        actions: [
          { kind: "scroll", at: [0, 0], target: heading("2 · What code found first") },
          { kind: "highlight", at: [0.4, 5], target: heading("2 · What code found first", { next: true }) },
        ],
      },
      {
        url: "items/em-008.html",
        seconds: 5,
        actions: [
          { kind: "scroll", at: [0, 0], target: T(".panel", "Identity specialist", { offset: 70 }) },
          { kind: "highlight", at: [0.4, 5], target: T(".panel", "Identity specialist") },
        ],
      },
      {
        url: "items/at-04.html",
        seconds: 5,
        actions: [
          // The two IBANs side by side: the hidden text layer's (pass) and the page's (fail).
          { kind: "scroll", at: [0, 0], target: T(".panel", "Risk specialist", { offset: 70 }) },
          { kind: "highlight", at: [0.4, 5], target: T(".panel", "Risk specialist") },
        ],
      },
      {
        url: "items/vd-001.html",
        seconds: 5,
        actions: [
          { kind: "scroll", at: [0, 0], target: T("video", "", { offset: 120 }) },
          { kind: "media", at: [0, 5], target: T("video", ""), from: 2 },
          { kind: "highlight", at: [0.3, 5], target: T("video", "") },
        ],
      },
      {
        url: "cases/duplicate-invoice.html",
        seconds: 5,
        actions: [
          { kind: "scroll", at: [0, 0], target: heading("2 · A copy of the same invoice", { offset: 80 }) },
          { kind: "highlight", at: [0.4, 5], target: T(".followup", "same charge twice") },
        ],
      },
    ],
  },
  {
    name: "08-results",
    seconds: 30,
    url: "index.html",
    actions: [
      { kind: "scroll", at: [0, 1.8], target: heading("Results") },
      { kind: "highlight", at: [2, 8], target: T(".cards", "emails screened") },
      { kind: "scroll", at: [8, 9.8], target: T(".cards", "real receipt photos", { offset: 140 }) },
      { kind: "highlight", at: [10, 14], target: T(".cards", "real receipt photos") },
      { kind: "scroll", at: [14, 16], target: heading("Attack suite") },
      { kind: "scroll", at: [16.5, 21.5], by: 420 },
      { kind: "scroll", at: [22, 24], target: heading("Ordinary mail") },
      { kind: "highlight", at: [24.3, 30], target: T("p", "2 of 18 routine") },
    ],
  },
  {
    name: "09-budget",
    seconds: 18,
    url: "index.html",
    actions: [
      { kind: "scroll", at: [0, 2], target: heading("Budget & evidence") },
      { kind: "highlight", at: [2.2, 6], target: T("p", "hard cap in code") },
      { kind: "highlight", at: [6.2, 12], target: T(".cards", "headroom to the") },
      { kind: "scroll", at: [12, 13.5], target: T("img", "", { offset: 140 }) },
      { kind: "highlight", at: [13.7, 18], target: T("img", "") },
    ],
  },
  { name: "10-end-card", seconds: 5, file: path.join(__dirname, "end_card.html"), actions: [] },
];

// The voicemail from step 3 of the case, laid under clip 04 while its player plays: the
// sentence "We've changed banks this month, so please don't pay 1047 to the old account."
// (7.3-13.3 s of the recording; the silences around it were measured with silencedetect).
const VOICEMAIL = {
  file: path.join(ROOT, "site", "files", "vm-005-1047-new-bank.mp3"),
  clip: "04-the-voicemail",
  at: 3,
  from: 7.3,
  seconds: 6,
};

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

async function resolve(page, target) {
  // Mark the element with a data attribute so later frames find it cheaply.
  return page.evaluate((t) => {
    const all = [...document.querySelectorAll(t.sel)].filter((el) =>
      (el.textContent || "").includes(t.text),
    );
    let el = all[t.nth || 0];
    if (el && t.next) el = el.nextElementSibling;
    if (!el) return null;
    const id = el.dataset.fe || String(Math.random()).slice(2);
    el.dataset.fe = id;
    return id;
  }, target);
}

async function targetY(page, id, offset) {
  return page.evaluate(
    ([id, offset]) => {
      const el = document.querySelector(`[data-fe="${id}"]`);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const y = el.getBoundingClientRect().top + window.scrollY - offset;
      return Math.max(0, Math.min(max, y));
    },
    [id, offset],
  );
}

// A frame counts only once two captures in a row are identical: right after a jump, Chromium
// can still show tiles from the old position (or the last page), and a held frame would keep
// that glitch on screen for seconds. Returns false if the frame never settled.
async function stableShot(page, file) {
  const paint = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await paint();
  let prev = await page.screenshot({ type: "png" });
  for (let i = 0; i < 8; i++) {
    await paint();
    const cur = await page.screenshot({ type: "png" });
    if (cur.equals(prev)) {
      fs.writeFileSync(file, cur);
      return true;
    }
    prev = cur;
  }
  fs.writeFileSync(file, prev);
  return false;
}

async function renderPart(context, part, frameDir, startIndex, stats) {
  // A fresh tab per page: no tiles left over from the page before.
  const page = await context.newPage();
  if (part.file) await page.goto("file://" + part.file);
  else await page.goto(BASE + part.url);
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" });
  const n = Math.round(part.seconds * FPS);
  const state = new Map(); // action index -> resolved data
  let y = 0;
  let last = null;
  let index = startIndex;
  for (let f = 0; f < n; f++) {
    const t = f / FPS;
    const outlines = {};
    for (const [i, a] of part.actions.entries()) {
      const [t0, t1] = Array.isArray(a.at) ? a.at : [a.at, a.at];
      if (t < t0) continue;
      if (!state.has(i)) {
        const id = a.target ? await resolve(page, a.target) : null;
        if (a.target && id === null) throw new Error(`${part.url}: not found: ${JSON.stringify(a.target)}`);
        const s = { id, y0: y };
        if (a.kind === "scroll") {
          s.y1 = a.by !== undefined ? y + a.by : await targetY(page, id, a.target.offset ?? 100);
          const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
          s.y1 = clamp(s.y1, 0, max);
        }
        if (a.kind === "click") {
          await page.evaluate((id) => document.querySelector(`[data-fe="${id}"]`).click(), id);
        }
        state.set(i, s);
      }
      const s = state.get(i);
      if (a.kind === "scroll") {
        const p = t1 > t0 ? ease(clamp((t - t0) / (t1 - t0), 0, 1)) : 1;
        y = s.y0 + (s.y1 - s.y0) * p;
      } else if (a.kind === "highlight" && t <= t1) {
        const alpha = Math.min(1, (t - t0) / 0.35, (t1 - t) / 0.25 + 0.0001);
        outlines[s.id] = Math.max(outlines[s.id] || 0, clamp(alpha, 0, 1));
      } else if (a.kind === "media" && t <= t1) {
        await page.evaluate(
          async ([id, time]) => {
            const m = document.querySelector(`[data-fe="${id}"]`);
            // Wait for an event, but never forever: a frame is better than a hang.
            const once = (name, ms) =>
              new Promise((ok) => {
                m.addEventListener(name, ok, { once: true });
                setTimeout(ok, ms);
              });
            if (m.readyState < 1) {
              // The site's players load lazily (preload="none"): load this one now.
              m.preload = "auto";
              const ready = once("loadedmetadata", 5000);
              m.load();
              await ready;
            }
            // Seek while paused: a playing player in headless Chromium (no audio device)
            // stalls and its time display stops; a seek shows the exact time and progress.
            if (Math.abs(m.currentTime - time) < 1e-3) return;
            const seeked = once("seeked", 2000);
            m.currentTime = time;
            await seeked;
          },
          [s.id, a.from + (t - t0)],
        );
      }
    }
    const playing = part.actions.some((a) => a.kind === "media" && t >= a.at[0] && t <= a.at[1]);
    const key = JSON.stringify([Math.round(y), outlines, playing ? t : 0, state.size]);
    const file = path.join(frameDir, `${String(index).padStart(5, "0")}.png`);
    if (key === last) {
      fs.copyFileSync(path.join(frameDir, `${String(index - 1).padStart(5, "0")}.png`), file);
    } else {
      await page.evaluate(
        ([y, outlines, accent]) => {
          window.scrollTo(0, y);
          for (const el of document.querySelectorAll("[data-fe]")) {
            const a = outlines[el.dataset.fe] || 0;
            el.style.outline = a ? `4px solid rgba(${accent}, ${a})` : "";
            el.style.outlineOffset = a ? "6px" : "";
            el.style.boxShadow = a ? `0 0 0 10px rgba(${accent}, ${0.12 * a})` : "";
          }
        },
        [y, outlines, ACCENT],
      );
      if (!(await stableShot(page, file))) stats.unsettled++;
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

function encode(frameDir, out) {
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(frameDir, "%05d.png"), ...X264, out,
  ]);
}

function duration(file) {
  return Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])
      .toString()
      .trim(),
  );
}

async function main() {
  const out = path.resolve(process.argv[2] || "video-out");
  const cutOnly = process.argv.includes("--cut"); // reassemble the full cut from existing clips
  const only = new Set(process.argv.slice(3).filter((a) => a !== "--cut"));
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE });
  const timeline = [];
  let start = 0;
  for (const clip of CLIPS) {
    const entry = { clip: clip.name, start, seconds: clip.seconds };
    timeline.push(entry);
    start += clip.seconds;
    if (cutOnly || (only.size && !only.has(clip.name))) continue;
    const frameDir = fs.mkdtempSync(path.join(out, `.frames-${clip.name}-`));
    let index = 0;
    const stats = { captured: 0, unsettled: 0 };
    for (const part of clip.parts || [clip]) index = await renderPart(context, part, frameDir, index, stats);
    const mp4 = path.join(out, `${clip.name}.mp4`);
    encode(frameDir, mp4);
    fs.rmSync(frameDir, { recursive: true, force: true });
    entry.file = path.basename(mp4);
    entry.measured = duration(mp4);
    entry.unsettled = stats.unsettled;
    console.log(
      `${clip.name}: ${index} frames (${stats.captured} captured, ${stats.unsettled} unsettled), ` +
        `${entry.measured.toFixed(3)} s`,
    );
  }
  await browser.close();
  for (const e of timeline) e.file = `${e.clip}.mp4`;
  fs.writeFileSync(path.join(out, "timeline.json"), JSON.stringify({ fps: FPS, total: start, clips: timeline }, null, 2));
  const missing = CLIPS.filter((c) => !fs.existsSync(path.join(out, `${c.name}.mp4`)));
  if (missing.length) {
    console.log(`full cut skipped: not rendered yet: ${missing.map((c) => c.name).join(", ")}`);
    return;
  }

  // The full cut: clips back to back, with the voicemail excerpt under clip 04.
  const list = path.join(out, ".concat.txt");
  fs.writeFileSync(list, CLIPS.map((c) => `file '${path.join(out, c.name + ".mp4")}'`).join("\n") + "\n");
  const silent = path.join(out, ".silent.mp4");
  // Re-encoded, not stream-copied: a copied join of separate encodes can decode with pieces of
  // the previous clip after a seek.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, ...X264, silent]);
  const vmStart = timeline.find((e) => e.clip === VOICEMAIL.clip).start + VOICEMAIL.at;
  const full = path.join(out, "forgeember-footage-3min.mp4");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-i", silent,
    "-ss", String(VOICEMAIL.from), "-t", String(VOICEMAIL.seconds), "-i", VOICEMAIL.file,
    "-filter_complex",
    `[1:a]afade=t=in:d=0.3,afade=t=out:st=${VOICEMAIL.seconds - 0.5}:d=0.5,adelay=${vmStart * 1000}|${vmStart * 1000},apad[a]`,
    "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", String(start), full,
  ]);
  fs.rmSync(list);
  fs.rmSync(silent);
  console.log(`full cut: ${duration(full).toFixed(3)} s (target ${start} s)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
