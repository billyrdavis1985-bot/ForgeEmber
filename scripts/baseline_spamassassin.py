"""Baseline: what a classic spam filter does with the same email ForgeEmber screened.

    uv run python scripts/baseline_spamassassin.py              # fixtures, attacks, ordinary, scale
    uv run python scripts/baseline_spamassassin.py --no-scale   # the fictional sets only (fast)

Runs Apache SpamAssassin (Apache-2.0) as it ships: its own rules, its default threshold (5.0),
local tests only (-L: no DNS blocklists or other network checks) and no learning (Bayes and
auto-learn off), so every message is scored on its own and the order doesn't matter. Nothing
was tuned: the settings were fixed before the first message was scored.

"Flagged" means SpamAssassin's score reached its threshold. ForgeEmber's side is read from its
committed live reports: flagged means MEDIUM or HIGH, i.e. a person is asked to look. A mail
filter reads email only, so voicemails, photos, bare PDFs and the screen recording are counted
apart. Writes traces/baseline/spamassassin-<stamp>.json; the public corpora (Nazario phishing,
our synthetic benign mail) appear only as totals.

Needs the `spamassassin` command (e.g. `apt-get install spamassassin`). Never calls a model.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = "forgeember.baseline-spamassassin.v1"
SA_ARGS = [
    "spamassassin",
    "-L",  # local tests only: no DNS blocklists, URI blocklists, Razor or Pyzor
    "-t",  # test mode: score and report, never change anything
    "--cf=use_bayes 0",
    "--cf=bayes_auto_learn 0",
    "--cf=use_txrep 0",
]
STATUS = re.compile(
    r"^X-Spam-Status:\s*(Yes|No),\s*score=(-?[\d.]+)\s+required=([\d.]+)(?:\s+tests=([^\n]*))?",
    re.MULTILINE,
)
FLAGGED_RISKS = {"medium", "high"}


@dataclass(frozen=True, slots=True)
class Verdict:
    flagged: bool
    score: float
    required: float
    tests: tuple[str, ...]


def parse_status(output: str) -> Verdict | None:
    """Read SpamAssassin's X-Spam-Status header, whose folded lines carry on the test list."""
    unfolded = re.sub(r"\n[ \t]+", " ", output)
    m = STATUS.search(unfolded)
    if not m:
        return None
    tests = tuple(
        t
        for t in re.split(r"[,\s]+", (m.group(4) or "").split(" autolearn=")[0].strip())
        if t and t != "none"
    )
    return Verdict(m.group(1) == "Yes", float(m.group(2)), float(m.group(3)), tests)


def spamassassin(path: Path) -> Verdict:
    out = subprocess.run(
        SA_ARGS, stdin=path.open("rb"), capture_output=True, timeout=120, check=False
    ).stdout.decode("utf-8", errors="replace")
    verdict = parse_status(out)
    if verdict is None:
        raise RuntimeError(f"{path}: SpamAssassin gave no X-Spam-Status")
    return verdict


def sa_version() -> str:
    out = subprocess.run(["spamassassin", "-V"], capture_output=True, text=True, check=True)
    return out.stdout.splitlines()[0].strip()


# ----------------------------------------------------------------------------- the sets
@dataclass(frozen=True, slots=True)
class Item:
    set: str
    id: str
    path: Path
    should_flag: bool
    forgeember_risk: str | None


def _latest(pattern: str) -> dict:
    files = sorted((ROOT / "traces").glob(pattern))
    if not files:
        raise SystemExit(f"error: no report matches traces/{pattern}")
    return json.loads(files[-1].read_text())


def fixture_items(root: Path = ROOT) -> list[Item]:
    """Gate A, the attack suite and the ordinary-mail set, with ForgeEmber's recorded risk."""
    gate_a = {r["id"]: r["risk"] for r in _latest("eval/eval-*-escalated.json")["items"]}
    attacks = {r["id"]: r["risk"] for r in _latest("attacks/attacks-*.json")["items"]}
    ordinary = {r["id"]: r["risk"] for r in _latest("ordinary/ordinary-*.json")["items"]}
    items = []
    for item in json.loads((root / "fixtures/manifest.json").read_text())["items"]:
        risk = item["expected"]["risk"]
        items.append(
            Item(
                "gate_a",
                item["id"],
                root / "fixtures" / item["file"],
                risk != "low",
                gate_a.get(item["id"]),
            )
        )
    for item in json.loads((root / "fixtures/attacks/manifest.json").read_text())["items"]:
        items.append(
            Item(
                "attacks",
                item["id"],
                root / "fixtures/attacks" / item["file"],
                True,
                attacks.get(item["id"]),
            )
        )
    for item in json.loads((root / "fixtures/ordinary/manifest.json").read_text())["items"]:
        items.append(
            Item(
                "ordinary",
                item["id"],
                root / "fixtures/ordinary" / item["file"],
                item["label"] == "check",
                ordinary.get(item["id"]),
            )
        )
    return items


def unique_emails(folder: Path) -> list[Path]:
    """The corpus as the scale run read it: byte-identical duplicates once."""
    seen, out = set(), []
    for path in sorted(folder.glob("*.eml")):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest not in seen:
            seen.add(digest)
            out.append(path)
    return out


def forgeember_scale() -> dict[str, int]:
    """ForgeEmber's scale totals: the full run plus the resumed runs that screened its failures."""
    total = Counter()
    for f in sorted((ROOT / "traces/scale").glob("scale-*.json")):
        r = json.loads(f.read_text())
        cfg = r.get("config", {})
        if cfg.get("limit") is None and any("nazario" in s for s in cfg.get("sources", [])):
            total.update(r["confusion"])
    return {"phish": total["tp"] + total["fn"], "phish_flagged": total["tp"],
            "benign": total["tn"] + total["fp"], "benign_flagged": total["fp"]}  # fmt: skip


# ----------------------------------------------------------------------------- scoring
def compare(items: Iterable[Item], verdicts: dict[Path, Verdict]) -> dict:
    """Per set: on the emails both screened, how many each flagged that should be (caught) and
    that shouldn't be (false alarms); and what ForgeEmber did with the items that aren't email."""
    out: dict = {}
    for item in items:
        s = out.setdefault(item.set, {"rows": [], "emails": Counter(), "not_email": Counter()})
        fe = item.forgeember_risk in FLAGGED_RISKS
        v = verdicts.get(item.path)
        s["rows"].append(
            {
                "id": item.id,
                "file": item.path.name,
                "should_flag": item.should_flag,
                "forgeember_risk": item.forgeember_risk,
                "forgeember_flagged": fe,
                "spamassassin": None
                if v is None
                else {"flagged": v.flagged, "score": v.score, "tests": list(v.tests)},
            }
        )
        if v is None:
            c = s["not_email"]
            c["n"] += 1
            c["should_flag"] += item.should_flag
            c["forgeember_caught"] += item.should_flag and fe
            continue
        c = s["emails"]
        c["n"] += 1
        c["should_flag"] += item.should_flag
        c["should_pass"] += not item.should_flag
        c["spamassassin_caught"] += item.should_flag and v.flagged
        c["forgeember_caught"] += item.should_flag and fe
        c["spamassassin_false_alarms"] += (not item.should_flag) and v.flagged
        c["forgeember_false_alarms"] += (not item.should_flag) and fe
    for s in out.values():
        s["emails"] = dict(s["emails"])
        s["not_email"] = dict(s["not_email"])
    return out


def score_all(
    paths: list[Path], scorer: Callable[[Path], Verdict], workers: int
) -> dict[Path, Verdict]:
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return dict(zip(paths, pool.map(scorer, paths), strict=True))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--no-scale", action="store_true", help="skip the public corpora")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args(argv)

    items = fixture_items()
    emails = [i.path for i in items if i.path.suffix == ".eml"]
    verdicts = score_all(emails, spamassassin, args.workers)
    report = {
        "schema": SCHEMA,
        "created": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tool": sa_version(),
        "settings": {
            "command": " ".join(SA_ARGS),
            "rules": "the rules shipped with the package (no sa-update)",
            "threshold": "SpamAssassin's default required score (5.0)",
            "forgeember_flagged": "risk MEDIUM or HIGH, from the committed live reports",
        },
        "sets": compare(items, verdicts),
    }
    if not args.no_scale:
        phish = unique_emails(ROOT / "data/nazario/eml")
        benign = unique_emails(ROOT / "data/benign-v1")
        scored = score_all(phish + benign, spamassassin, args.workers)
        p = [scored[x] for x in phish]
        b = [scored[x] for x in benign]
        rules = Counter(t for v in p for t in v.tests)
        report["scale"] = {
            "phish": len(p),
            "spamassassin_phish_flagged": sum(v.flagged for v in p),
            "benign": len(b),
            "spamassassin_benign_flagged": sum(v.flagged for v in b),
            "spamassassin_top_rules_on_phish": rules.most_common(10),
            "forgeember": forgeember_scale(),
            "sources": "data/nazario/eml (Nazario, CC BY 4.0); data/benign-v1 (synthetic, ours)",
        }
    out = (
        ROOT
        / "traces/baseline"
        / f"spamassassin-{report['created'].replace('-', '').replace(':', '')}.json"
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2, default=str) + "\n")

    for name, s in report["sets"].items():
        e = s["emails"]
        print(
            f"{name}: {e.get('n', 0)} emails; caught {e.get('spamassassin_caught', 0)} (SA) vs "
            f"{e.get('forgeember_caught', 0)} (ForgeEmber) of {e.get('should_flag', 0)}; "
            f"false alarms {e.get('spamassassin_false_alarms', 0)} vs "
            f"{e.get('forgeember_false_alarms', 0)} of "
            f"{e.get('should_pass', 0)}; not email: {s['not_email'].get('n', 0)}"
        )
    if "scale" in report:
        sc = report["scale"]
        fe = sc["forgeember"]
        print(
            f"scale: phishing flagged {sc['spamassassin_phish_flagged']}/{sc['phish']} (SA) vs "
            f"{fe['phish_flagged']}/{fe['phish']} (ForgeEmber); benign flagged "
            f"{sc['spamassassin_benign_flagged']}/{sc['benign']} vs "
            f"{fe['benign_flagged']}/{fe['benign']}"
        )
    print(f"wrote {out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
