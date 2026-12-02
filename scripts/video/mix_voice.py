"""Lay the AI narration over the 3-minute footage, each line at its segment's exact start.

    uv run python scripts/video/mix_voice.py FOOTAGE.mp4 TIMELINE.json VOICE_DIR OUT.mp4 [--burn]

FOOTAGE and TIMELINE come from scripts/video/render_clips.js. VOICE_DIR holds one audio file
per narration line, named by segment as in docs/SUBMISSION.md: 01.mp3 ... 11.mp3, with
segment 4 in two parts, 04a (before the voicemail plays) and 04b (after it). Any of
mp3/wav/m4a. A line that would run past its window is refused, so the cut can't drift: the
output is exactly as long as the footage (3:00.000), with the footage's own audio (the
voicemail excerpt) kept underneath.

Captions: OUT.srt is written beside the video, from scripts/video/narration.json (the line
for each voice file's name), timed to where that file actually plays. --burn also draws them
into the picture at the bottom, for people who watch with the sound off.

Uses ffmpeg/ffprobe only. Never calls a model.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
from pathlib import Path

# Where a line starts within its segment, and when it must end (seconds from segment start).
# 04a ends before the voicemail plays (3-9 s into segment 4); 04b starts after it.
WINDOWS = {"04a": (0.0, 3.0), "04b": (9.0, None)}
EXTENSIONS = (".mp3", ".wav", ".m4a")
NARRATION = Path(__file__).with_name("narration.json")
CAPTION_CHARS = 42  # per caption line; two lines at most
# White on a soft dark box, bottom centre, sized for 1080p (libass scales from a 288-line canvas).
CAPTION_STYLE = (
    "FontName=DejaVu Sans,FontSize=11,PrimaryColour=&H00FFFFFF,BackColour=&H33141412,"
    "OutlineColour=&H33141412,BorderStyle=3,Outline=5,Shadow=0,MarginV=14,Alignment=2"
)
# Every input is brought to 48 kHz stereo before mixing. Without it the mix takes the footage's
# format, the 16 kHz mono voicemail excerpt, and the narration loses everything above 8 kHz.
AUDIO_FORMAT = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"
# YouTube turns loud videos down to about -14 LUFS but never turns quiet ones up: normalize to it.
LOUDNESS = "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000"
X264 = ["-c:v", "libx264", "-preset", "slow", "-crf", "16", "-g", "30", "-pix_fmt", "yuv420p"]


def _two_rows(words: list[str], width: int) -> str:
    """One caption: a single row if it fits, else two rows split near the middle."""
    text = " ".join(words)
    if len(text) <= width or len(words) < 2:
        return text
    cut = min(range(1, len(words)), key=lambda i: abs(len(" ".join(words[:i])) - len(text) / 2))
    return " ".join(words[:cut]) + "\n" + " ".join(words[cut:])


def chunks(text: str, width: int = CAPTION_CHARS) -> list[str]:
    """A line of narration as captions of at most two rows of about ``width`` characters,
    broken at sentence ends and balanced, so no caption is a lone word."""
    out: list[str] = []
    for sentence in re.split(r"(?<=[.?!])\s+", text.strip()):
        words = sentence.split()
        parts = max(1, math.ceil(len(sentence) / (2 * width)))
        left = len(sentence)  # characters still to place
        group: list[str] = []
        done = 0
        for word in words:
            group.append(word)
            done += len(word) + 1
            if parts > 1 and done >= left / parts:  # this caption has its share: start the next
                out.append(_two_rows(group, width))
                group, parts, left, done = [], parts - 1, left - done, 0
        if group:
            out.append(_two_rows(group, width))
    return out


def srt_time(t: float) -> str:
    ms = round(t * 1000)
    return f"{ms // 3_600_000:02d}:{ms // 60_000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def captions(placed: list[tuple[str, float, float]]) -> str:
    """SRT for (text, start, length) lines: each line's captions share its time by length."""
    cues: list[tuple[float, float, str]] = []
    for text, start, length in placed:
        parts = chunks(text)
        total = sum(len(c) for c in parts) or 1
        t = start
        for c in parts:
            span = length * len(c) / total
            cues.append((t, t + span, c))
            t += span
    return "".join(
        f"{i}\n{srt_time(a)} --> {srt_time(b)}\n{c}\n\n" for i, (a, b, c) in enumerate(cues, 1)
    )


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
    parser.add_argument("--burn", action="store_true", help="draw the captions into the video")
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
        chains.append(f"[{i}:a]{AUDIO_FORMAT},adelay={ms}|{ms}[v{i}]")
        labels.append(f"[v{i}]")
    chains.append(f"[0:a]{AUDIO_FORMAT}[f]")
    mix = (
        f"[f]{''.join(labels)}amix=inputs={len(lines) + 1}:normalize=0:duration=first,"
        f"{LOUDNESS}[a]"
    )
    narration = json.loads(NARRATION.read_text())["lines"]
    missing = [f.stem for f, *_ in lines if f.stem not in narration]
    if missing:
        print(f"error: no narration text for {', '.join(missing)}", file=sys.stderr)
        return 1
    srt = args.out.with_suffix(".srt")
    srt.write_text(captions([(narration[f.stem], start, d) for f, start, d, _ in lines]))
    video = (
        ["-vf", f"subtitles={srt}:force_style='{CAPTION_STYLE}'", *X264]
        if args.burn
        else ["-c:v", "copy"]
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join([*chains, mix]),
         "-map", "0:v", "-map", "[a]", *video, "-c:a", "aac", "-b:a", "192k",
         "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-t", str(total), str(args.out)],
        check=True,
    )  # fmt: skip
    got = duration(args.out)
    for f, start, d, _ in lines:
        print(f"{f.name}: {start:6.2f}-{start + d:6.2f} s")
    print(f"{args.out}: {got:.3f} s (target {total:.3f} s); captions: {srt.name}")
    return 0 if abs(got - total) < 0.05 else 1


if __name__ == "__main__":
    raise SystemExit(main())
