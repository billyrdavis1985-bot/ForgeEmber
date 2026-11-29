"""scripts/preflight.py: the check run before the final PR. Each check is tested on a
temporary folder, never on the repo itself, so CI doesn't change state as the Dec 1 steps
fill things in."""

import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("preflight", ROOT / "scripts/preflight.py")
preflight = importlib.util.module_from_spec(spec)
sys.modules["preflight"] = preflight
spec.loader.exec_module(preflight)

SPENT = 4_136_199_108  # $4.14
# Assembled at runtime so this file never holds a token-shaped string.
FAKE_META = "LLM_" + "1234567" + "_" + "x9" * 12


def _root(
    tmp_path: Path, files: dict[str, str] | None = None, *, snapshot: dict | None = None
) -> Path:
    snap = {
        "spent_nusd": SPENT,
        "cap_nusd": 9_000_000_000,
        "calls_open": 0,
        "open_nusd": 0,
        "last_ts": "2026-12-01T18:00:00.000Z",
        "last_reconciliation": {
            "ts": "2026-12-01T19:00:00.000Z",
            "difference_nusd": 900_000_000,
            "meta_total_nusd": 3_500_000_000,
            "ledger_total_nusd": SPENT,
        },
    }
    snap.update(snapshot or {})
    (tmp_path / "traces").mkdir(exist_ok=True)
    (tmp_path / "traces" / "budget-snapshot.json").write_text(json.dumps(snap))
    for name, text in (files or {}).items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return tmp_path


# ----------------------------------------------------------------------------- filled in
def test_the_video_link_must_replace_the_placeholder(tmp_path):
    placeholder = "[replay](x) · demo video: _link goes here on Dec 1_\n"
    assert not preflight.check_video_link(_root(tmp_path, {"README.md": placeholder})).ok
    assert not preflight.check_video_link(_root(tmp_path, {"README.md": "demo video: soon\n"})).ok
    linked = "demo video: [3 minutes](https://www.youtube.com/watch?v=abc123)\n"
    result = preflight.check_video_link(_root(tmp_path, {"README.md": linked}))
    assert result.ok and result.detail == "https://www.youtube.com/watch?v=abc123"


@pytest.mark.parametrize(
    ("text", "ok"),
    [
        ("> **Budget.** ... Total spent: ⟨$Z⟩.\n", False),  # not filled in
        ("> **Budget.** ... Total spent: $3.66.\n", False),  # an old figure
        ("> **Budget.** ... Total spent: $4.14.\n", True),
    ],
)
def test_the_total_spent_must_match_the_ledger(tmp_path, text, ok):
    head = "The one value left to fill is the final total spent, ⟨$Z⟩: read it from the ledger.\n"
    root = _root(tmp_path, {"docs/SUBMISSION.md": head + text})
    result = preflight.check_total_spent(root)
    assert result.ok is ok
    if not ok:
        assert "$4.14" in result.detail  # says what to write


def test_the_readme_budget_row_must_match_the_ledger(tmp_path):
    row = "| **Budget** | ${} of a $9.00 hard cap enforced in code |\n"
    stale = _root(tmp_path, {"README.md": row.format("4.01")})
    assert not preflight.check_readme_budget_row(stale).ok
    fresh = _root(tmp_path, {"README.md": row.format("4.14")})
    assert preflight.check_readme_budget_row(fresh).ok


def test_the_usage_screenshot_must_be_a_png(tmp_path):
    root = _root(tmp_path)
    assert not preflight.check_usage_screenshot(root).ok
    shot = root / "docs" / "assets" / "meta-usage.png"
    shot.parent.mkdir(parents=True)
    shot.write_bytes(b"GIF89a....")
    assert not preflight.check_usage_screenshot(root).ok
    shot.write_bytes(preflight.PNG_MAGIC + b"\x00" * 16)
    assert preflight.check_usage_screenshot(root).ok


@pytest.mark.parametrize(
    ("text", "ok"),
    [
        (None, False),
        ("not json {", False),
        ('{"messages": [{"role": "user"}]}', True),
        ('{"type": "user"}\n{"type": "assistant"}\n', True),  # one object per line
    ],
)
def test_the_muse_code_trajectory_must_exist_and_parse(tmp_path, text, ok):
    root = _root(tmp_path)
    if text is not None:
        (root / "traces" / "muse-code-trajectory.json").write_text(text)
    assert preflight.check_muse_code_trajectory(root).ok is ok


# ----------------------------------------------------------------------------- consistent
@pytest.mark.parametrize(
    ("change", "ok", "says"),
    [
        ({}, True, "Meta $3.50"),
        ({"last_ts": "2026-12-01T20:00:00.000Z"}, False, "calls made after"),
        ({"last_reconciliation": None}, False, "no reconciliation"),
        (
            {
                "last_reconciliation": {
                    "ts": "2026-12-01T19:00:00.000Z",
                    "difference_nusd": -1,
                    "meta_total_nusd": SPENT + 1,
                    "ledger_total_nusd": SPENT,
                }
            },
            False,
            "below Meta",
        ),
    ],
)
def test_the_last_reconciliation_must_follow_the_last_call(tmp_path, change, ok, says):
    result = preflight.check_reconciled(_root(tmp_path, snapshot=change))
    assert result.ok is ok and says in result.detail


def test_spend_must_be_settled_and_under_the_cap(tmp_path):
    assert preflight.check_under_cap(_root(tmp_path)).ok
    assert not preflight.check_under_cap(_root(tmp_path, snapshot={"calls_open": 1})).ok
    assert not preflight.check_under_cap(_root(tmp_path, snapshot={"spent_nusd": 9_000_000_001})).ok


def test_secrets_are_found_in_traces_but_never_printed(tmp_path, capsys):
    root = _root(
        tmp_path,
        {
            "README.md": "ok\n",
            "docs/BUDGET.md": "Each line is checked against `Authorization:` first.\n",
        },
    )
    assert preflight.check_secrets(root).ok  # docs name the patterns; they aren't scanned
    (root / "traces" / "muse-code-trajectory.json").write_text(
        json.dumps({"output": f"export MODEL_API_KEY={FAKE_META}"})
    )
    result = preflight.check_secrets(root)
    assert not result.ok and "traces/muse-code-trajectory.json" in result.detail
    assert FAKE_META not in result.detail and FAKE_META not in capsys.readouterr().out


def test_a_check_that_cannot_run_fails_instead_of_crashing(tmp_path):
    results = {r.name: r for r in preflight.run(tmp_path)}  # an empty folder: nothing to read
    assert len(results) == len(preflight.CHECKS)
    assert not any(r.ok for r in results.values())
    assert results["video link"].detail.startswith("could not check")
