"""scripts/baseline_spamassassin.py: reading SpamAssassin's verdict and comparing it with
ForgeEmber's recorded results. A fake scorer stands in for SpamAssassin, so CI needs no install."""

import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "baseline_spamassassin", ROOT / "scripts/baseline_spamassassin.py"
)
baseline = importlib.util.module_from_spec(spec)
sys.modules["baseline_spamassassin"] = baseline
spec.loader.exec_module(baseline)

FOLDED = """Received: from localhost
X-Spam-Checker-Version: SpamAssassin 4.0.0
X-Spam-Status: Yes, score=7.3 required=5.0 tests=FREEMAIL_FROM,HTML_MESSAGE,
\tPHISH_URI,URIBL_ABUSE_SURBL autolearn=disabled version=4.0.0
Subject: hello
"""


def test_reads_a_folded_status_header():
    v = baseline.parse_status(FOLDED)
    assert v.flagged and v.score == 7.3 and v.required == 5.0
    assert v.tests == ("FREEMAIL_FROM", "HTML_MESSAGE", "PHISH_URI", "URIBL_ABUSE_SURBL")


def test_reads_a_clean_message_with_a_negative_score_and_no_tests():
    v = baseline.parse_status("X-Spam-Status: No, score=-0.1 required=5.0 tests=none\n")
    assert not v.flagged and v.score == -0.1 and v.tests == ()
    assert baseline.parse_status("no header here") is None


def test_settings_are_offline_and_never_learn():
    args = " ".join(baseline.SA_ARGS)
    assert "-L" in baseline.SA_ARGS  # no DNS or network tests
    assert "use_bayes 0" in args and "bayes_auto_learn 0" in args  # order can't matter


def test_compare_counts_catches_and_false_alarms_on_the_same_emails():
    yes = baseline.Verdict(True, 9.0, 5.0, ("X",))
    no = baseline.Verdict(False, 0.1, 5.0, ())
    items = [
        baseline.Item("s", "fraud-1", Path("a.eml"), True, "high"),  # both catch
        baseline.Item("s", "fraud-2", Path("b.eml"), True, "medium"),  # only ForgeEmber
        baseline.Item("s", "routine", Path("c.eml"), False, "medium"),  # ForgeEmber false alarm
        baseline.Item("s", "routine-2", Path("d.eml"), False, "low"),  # SA false alarm
        baseline.Item("s", "voicemail", Path("e.mp3"), True, "high"),  # not an email
    ]
    verdicts = {Path("a.eml"): yes, Path("b.eml"): no, Path("c.eml"): no, Path("d.eml"): yes}
    s = baseline.compare(items, verdicts)["s"]
    assert s["emails"] == {
        "n": 4,
        "should_flag": 2,
        "should_pass": 2,
        "spamassassin_caught": 1,
        "forgeember_caught": 2,
        "spamassassin_false_alarms": 1,
        "forgeember_false_alarms": 1,
    }
    assert s["not_email"] == {"n": 1, "should_flag": 1, "forgeember_caught": 1}
    assert s["rows"][4]["spamassassin"] is None


def test_fixture_sets_line_up_with_forgeembers_reports():
    items = baseline.fixture_items()
    by_set = {}
    for i in items:
        by_set.setdefault(i.set, []).append(i)
    assert {k: len(v) for k, v in by_set.items()} == {"gate_a": 25, "attacks": 10, "ordinary": 25}
    assert all(i.forgeember_risk for i in items)  # every item has a recorded live result
    assert all(i.path.exists() for i in items)


def test_scale_totals_combine_the_full_run_and_its_resumed_runs():
    assert baseline.forgeember_scale() == {
        "phish": 3458,
        "phish_flagged": 3340,
        "benign": 3000,
        "benign_flagged": 9,
    }


def test_duplicates_are_read_once(tmp_path):
    (tmp_path / "a.eml").write_text("same")
    (tmp_path / "b.eml").write_text("same")
    (tmp_path / "c.eml").write_text("other")
    assert [p.name for p in baseline.unique_emails(tmp_path)] == ["a.eml", "c.eml"]
