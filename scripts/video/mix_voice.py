"""Lay the AI narration over the 3-minute footage, each line at its segment's exact start.

    uv run python scripts/video/mix_voice.py FOOTAGE.mp4 TIMELINE.json VOICE_DIR OUT.mp4

FOOTAGE and TIMELINE come from scripts/video/render_clips.js. VOICE_DIR holds one audio file
per narration line, named by segment as in docs/SUBMISSION.md: 01.mp3 ... 11.mp3, with
segment 4 in two parts, 04a (before the voicemail plays) and 04b (after it). Any of
mp3/wav/m4a. A line that would run past its window is refused, so the cut can't drift: the
output is exactly as long as the footage (3:00.000), with the footage's own audio (the
voicemail excerpt) kept underneath.

Uses ffmpeg/ffprobe only. Never calls a model.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

# Where a line starts within its segment, and when it must end (seconds from segment start).
# 04a ends before the voicemail plays (3-9 s into segment 4); 04b starts after it.
WINDOWS = {"04a": (0.0, 3.0), "04b": (9.0, None)}
EXTENSIONS = (".mp3", ".wav", ".m4a")


def duration(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        check=True,
        capture_output=True,
        text=True,
    )
    return float(out.stdout.strip())


def placements(timeline: dict, voice_dir: Path) -> list[tuple[Path, float, float, float]]:
    """(file, start in the cut, its length, the most it may run) for each voice line found."""
    segments = {c["clip"][:2]: c for c in timeline["clips"]}
    found = []
    for f in sorted(voice_dir.iterdir()):
        if f.suffix.lower() not in EXTENSIONS:
            continue
        key = f.stem
        seg = segments.get(key[:2])
        if seg is None:
            raise SystemExit(f"error: {f.name}: no segment {key[:2]} in the timeline")
        offset, end = WINDOWS.get(key, (0.0, None))
        limit = (end if end is not None else seg["seconds"]) - offset
        found.append((f, seg["start"] + offset, duration(f), limit))
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("footage", type=Path)
    parser.add_argument("timeline", type=Path)
    parser.add_argument("voice_dir", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args(argv)
    timeline = json.loads(args.timeline.read_text())
    total = float(timeline["total"])
    lines = placements(timeline, args.voice_dir)
    too_long = [(f, d, lim) for f, _, d, lim in lines if d > lim + 0.05]
    for f, d, lim in too_long:
        print(f"too long: {f.name} is {d:.2f} s, its window is {lim:.2f} s", file=sys.stderr)
    if too_long or not lines:
        print(
            "error: nothing mixed" if not lines else "error: shorten those lines", file=sys.stderr
        )
        return 1
    inputs = ["-i", str(args.footage)]
    chains, labels = [], []
    for i, (f, start, _, _) in enumerate(lines, start=1):
        inputs += ["-i", str(f)]
        ms = round(start * 1000)
        chains.append(f"[{i}:a]aresample=48000,adelay={ms}|{ms}[v{i}]")
        labels.append(f"[v{i}]")
    mix = f"[0:a]{''.join(labels)}amix=inputs={len(lines) + 1}:normalize=0:duration=first[a]"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join([*chains, mix]),
         "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
         "-t", str(total), str(args.out)],
        check=True,
    )  # fmt: skip
    got = duration(args.out)
    for f, start, d, _ in lines:
        print(f"{f.name}: {start:6.2f}-{start + d:6.2f} s")
    print(f"{args.out}: {got:.3f} s (target {total:.3f} s)")
    return 0 if abs(got - total) < 0.05 else 1


if __name__ == "__main__":
    raise SystemExit(main())
