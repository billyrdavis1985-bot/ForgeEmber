"""Before the final PR: is everything filled in, fresh and consistent?

    uv run python scripts/preflight.py

Run it last on Dec 1, after the steps in docs/SUBMISSION.md ("Proof of usage"), and again
on the final PR's branch. Each check prints PASS or FAIL with what to do; the exit code is 1
while anything fails. Until those steps are done, the Dec 1 checks fail by design.

Offline and read-only: no network, no key. It reads only committed files (README, docs/,
traces/, site/), never var/ (the local ledger) or .env, and it never prints a secret.
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from forgeember.budget.publish import publish, snapshot_from_traces
from forgeember.config import Paths, find_root
from forgeember.site import build_site

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
VIDEO_PLACEHOLDER = "_link goes here on Dec 1_"
SPEND_PLACEHOLDER = "Total spent: ⟨$Z⟩"
VIDEO_LINK = re.compile(r"demo video:\s*\[[^\]]+\]\((https?://[^)\s]+)\)", re.IGNORECASE)
TOTAL_SPENT = re.compile(r"Total spent: \$(\d+\.\d{2})\b")
README_BUDGET_ROW = re.compile(r"\| \*\*Budget\*\* \| \$(\d+\.\d{2}) of a \$9\.00 hard cap")


@dataclass(frozen=True, slots=True)
class Result:
    name: str
    ok: bool
    detail: str


def _snapshot(root: Path) -> dict:
    return json.loads((root / "traces" / "budget-snapshot.json").read_text(encoding="utf-8"))


def _dollars(nusd: int) -> str:
    return f"{nusd / 1e9:.2f}"


# ----------------------------------------------------------------------------- filled in
def check_video_link(root: Path) -> Result:
    text = (root / "README.md").read_text(encoding="utf-8")
    if VIDEO_PLACEHOLDER in text:
        return Result("video link", False, "README still says 'link goes here': add the video URL")
    m = VIDEO_LINK.search(text)
    if not m:
        return Result("video link", False, "README has no 'demo video: [..](https://..)' link")
    return Result("video link", True, m.group(1))


def check_total_spent(root: Path) -> Result:
    text = (root / "docs" / "SUBMISSION.md").read_text(encoding="utf-8")
    want = _dollars(_snapshot(root)["spent_nusd"])
    if SPEND_PLACEHOLDER in text:
        return Result("total spent", False, f"SUBMISSION.md still has ⟨$Z⟩: fill in ${want}")
    found = TOTAL_SPENT.findall(text)
    if found != [want]:
        return Result(
            "total spent", False, f"SUBMISSION.md says {found or 'nothing'}, ledger ${want}"
        )
    return Result("total spent", True, f"${want}, as in the ledger")


def check_readme_budget_row(root: Path) -> Result:
    m = README_BUDGET_ROW.search((root / "README.md").read_text(encoding="utf-8"))
    want = _dollars(_snapshot(root)["spent_nusd"])
    if not m:
        return Result("README budget row", False, "the Results-at-a-glance Budget row is missing")
    if m.group(1) != want:
        return Result("README budget row", False, f"says ${m.group(1)}, ledger ${want}")
    return Result("README budget row", True, f"${want}")


def check_usage_screenshot(root: Path) -> Result:
    path = root / "docs" / "assets" / "meta-usage.png"
    if not path.exists():
        return Result(
            "usage screenshot", False, "save the Usage page as docs/assets/meta-usage.png"
        )
    with path.open("rb") as f:
        if f.read(8) != PNG_MAGIC:
            return Result("usage screenshot", False, "docs/assets/meta-usage.png is not a PNG")
    return Result("usage screenshot", True, "docs/assets/meta-usage.png")


def check_muse_code_trajectory(root: Path) -> Result:
    path = root / "traces" / "muse-code-trajectory.json"
    if not path.exists():
        return Result(
            "Muse Code trajectory",
            False,
            "run /export trajectory to traces/muse-code-trajectory.json",
        )
    text = path.read_text(encoding="utf-8", errors="replace")
    try:
        json.loads(text)
    except json.JSONDecodeError:
        try:  # some exports write one JSON object per line
            for line in filter(str.strip, text.splitlines()):
                json.loads(line)
        except json.JSONDecodeError:
            return Result("Muse Code trajectory", False, "the file is not JSON or JSON lines")
    return Result("Muse Code trajectory", True, f"{path.stat().st_size:,} bytes")


# ----------------------------------------------------------------------------- consistent
def check_budget_block(root: Path) -> Result:
    paths = Paths(root=root)
    stale = publish(paths, snapshot_from_traces(paths), check=True).changed
    if stale:
        names = ", ".join(str(p.relative_to(root)) for p in stale)
        return Result(
            "budget block", False, f"stale: {names}: run `uv run forgeember budget publish`"
        )
    return Result("budget block", True, "snapshot, chart and README block match traces/calls.jsonl")


def check_exports(root: Path) -> Result:
    paths = Paths(root=root)
    snap = snapshot_from_traces(paths)
    calls = sum(1 for line in paths.calls_trace.open(encoding="utf-8") if line.strip())
    problems = []
    if not paths.submission_trace.exists():
        problems.append("no submission-trace.jsonl")
    else:
        lines = sum(1 for line in paths.submission_trace.open(encoding="utf-8") if line.strip())
        if lines != calls:
            problems.append(f"submission-trace has {lines} calls, calls.jsonl {calls}")
    summary = json.loads(paths.submission_summary.read_text(encoding="utf-8"))
    if summary.get("budget") != snap:
        problems.append("summary.json's budget differs from the traces")
    trajectory = json.loads((root / "traces" / "usage-trajectory.json").read_text(encoding="utf-8"))
    if trajectory.get("calls") != calls or trajectory["totals"]["cost_nusd"] != snap["spent_nusd"]:
        problems.append("usage-trajectory.json is stale")
    if problems:
        fix = "run scripts/export_trace.py and scripts/export_usage_trajectory.py"
        return Result("trace exports", False, "; ".join(problems) + f": {fix}")
    return Result("trace exports", True, f"{calls:,} calls in every export")


def check_reconciled(root: Path) -> Result:
    snap = _snapshot(root)
    rec = snap.get("last_reconciliation")
    if not rec:
        return Result("reconciliation", False, "no reconciliation recorded")
    if rec["difference_nusd"] < 0:
        return Result("reconciliation", False, "the ledger is below Meta's figure")
    if rec["ts"] <= snap["last_ts"]:
        return Result(
            "reconciliation", False, f"calls made after the last reconciliation ({rec['ts'][:10]})"
        )
    return Result(
        "reconciliation",
        True,
        f"{rec['ts'][:10]}: Meta ${_dollars(rec['meta_total_nusd'])}, "
        f"ledger ${_dollars(rec['ledger_total_nusd'])}",
    )


def check_under_cap(root: Path) -> Result:
    snap = _snapshot(root)
    spent, cap = snap["spent_nusd"], snap["cap_nusd"]
    if snap.get("calls_open") or snap.get("open_nusd"):
        return Result("under the cap", False, "open reservations: settle or expire them first")
    return Result("under the cap", spent <= cap, f"${_dollars(spent)} of the ${_dollars(cap)} cap")


def check_site(root: Path) -> Result:
    committed = root / "site"
    with tempfile.TemporaryDirectory() as tmp:
        fresh = Path(tmp) / "site"
        build_site(Paths(root=root), fresh)

        def files(d: Path) -> set[Path]:
            return {p.relative_to(d) for p in d.rglob("*") if p.is_file()}

        a, b = files(fresh), files(committed) if committed.exists() else set()
        differ = [p for p in a & b if (fresh / p).read_bytes() != (committed / p).read_bytes()]
        stale = sorted(map(str, (a ^ b) | set(differ)))
    if stale:
        return Result(
            "replay site", False, f"{len(stale)} file(s) stale: run `uv run forgeember site build`"
        )
    return Result("replay site", True, f"site/ matches a fresh build ({len(a)} files)")


def _check_secrets_module():
    spec = importlib.util.spec_from_file_location(
        "check_secrets", Path(__file__).with_name("check_secrets.py")
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["check_secrets"] = module
    spec.loader.exec_module(module)
    return module


def check_secrets(root: Path) -> Result:
    """What runs and exports wrote (traces/, the Muse Code trajectory, site/) and the README.
    Not docs/: those are written by hand and name the patterns themselves ("Authorization:")."""
    if not (root / "README.md").exists() or not (root / "traces").is_dir():
        return Result("secrets", False, "nothing to scan: README.md or traces/ is missing")
    targets = [p for p in (root / "README.md", root / "traces", root / "site") if p.exists()]
    findings = _check_secrets_module().scan(targets)
    if findings:
        where = sorted({str(f.path.relative_to(root)) for f in findings})
        return Result(
            "secrets",
            False,
            f"{len(findings)} possible secret(s) in {', '.join(where[:3])}: "
            "run scripts/check_secrets.py on them",
        )
    return Result("secrets", True, "README, traces/ and site/ are clean")


CHECKS: tuple[Callable[[Path], Result], ...] = (
    check_video_link,
    check_total_spent,
    check_readme_budget_row,
    check_usage_screenshot,
    check_muse_code_trajectory,
    check_budget_block,
    check_exports,
    check_reconciled,
    check_under_cap,
    check_site,
    check_secrets,
)


def run(root: Path) -> list[Result]:
    results = []
    for check in CHECKS:
        try:
            results.append(check(root))
        except (OSError, ValueError, KeyError) as exc:
            name = check.__name__.removeprefix("check_").replace("_", " ")
            results.append(Result(name, False, f"could not check: {type(exc).__name__}: {exc}"))
    return results


def main() -> int:
    results = run(find_root())
    for r in results:
        print(f"{'PASS' if r.ok else 'FAIL'}  {r.name}: {r.detail}")
    failed = sum(not r.ok for r in results)
    print(
        f"\n{len(results) - failed} of {len(results)} pass" + ("" if not failed else ": not ready")
    )
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
