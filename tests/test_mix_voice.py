"""scripts/video/mix_voice.py: captions from the narration, timed to each voice line."""

import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("mix_voice", ROOT / "scripts/video/mix_voice.py")
mix = importlib.util.module_from_spec(spec)
sys.modules["mix_voice"] = mix
spec.loader.exec_module(mix)

NARRATION = json.loads((ROOT / "scripts/video/narration.json").read_text())["lines"]


def test_captions_are_two_rows_at_most_and_never_a_lone_word():
    for key, line in NARRATION.items():
        parts = mix.chunks(line)
        assert " ".join(p.replace("\n", " ") for p in parts) == line, key  # nothing lost
        for p in parts:
            rows = p.split("\n")
            assert len(rows) <= 2 and all(len(r) <= mix.CAPTION_CHARS + 4 for r in rows), (key, p)
            assert len(p.split()) > 1, (key, p)


def test_a_line_captions_its_own_time_in_order():
    srt = mix.captions([("First sentence here. And a second one.", 36.0, 4.0)])
    cues = re.findall(r"(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})", srt)
    assert cues[0][0] == "00:00:36,000" and cues[-1][1] == "00:00:40,000"
    assert cues[0][1] == cues[1][0]  # back to back, no gap or overlap
    assert mix.srt_time(127.25) == "00:02:07,250"


def test_the_narration_file_and_the_submission_doc_say_the_same_thing():
    doc = (ROOT / "docs/SUBMISSION.md").read_text()
    quoted = dict(re.findall(r'- \*\*(\d\d[ab]?)\*\* \*\([\d:]+\)\* "([^"]+)"', doc))
    quoted["07"] = re.search(r'Live console \(decided\): "([^"]+)"', doc).group(1)
    quoted["07-fallback"] = re.search(r'fallback clip is used: "([^"]+)"', doc).group(1)
    assert quoted == NARRATION


def test_every_voice_file_name_has_a_segment_or_window():
    keys = {k for k in NARRATION if k != "07-fallback"}
    assert keys == {f"{n:02d}" for n in range(1, 12)} - {"04"} | {"04a", "04b"}
