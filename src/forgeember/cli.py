"""`forgeember` command line. Phase 0 ships the budget commands."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from forgeember import __version__, envelope
from forgeember.actions import HoldQueue, carry_out, write_receipt
from forgeember.baseline import BaselineStore
from forgeember.budget.ledger import BudgetError, Ledger, Stage
from forgeember.budget.pricing import fmt_usd, usd_to_nusd
from forgeember.budget.publish import PublishError, publish, snapshot_from_ledger
from forgeember.budget.report import render_text, snapshot, summarize
from forgeember.config import Paths, find_root
from forgeember.ember.client import EmberClient, LiveCallsDisabled
from forgeember.pipeline import Screener, SkepticMode


def _open_ledger(paths: Paths) -> Ledger:
    return Ledger(db_path=paths.ledger_db, trace_path=paths.calls_trace)


def _cmd_report(args: argparse.Namespace, paths: Paths) -> int:
    with _open_ledger(paths) as ledger:
        summary = summarize(
            ledger.calls(),
            config=ledger.config,
            effective_limits=ledger.effective_stage_limits(),
            reconciliations=ledger.reconciliations(),
        )
    if args.json:
        print(json.dumps(snapshot(summary), indent=2, sort_keys=True))
    else:
        print(render_text(summary), end="")
    return 0


def _cmd_reconcile(args: argparse.Namespace, paths: Paths) -> int:
    with _open_ledger(paths) as ledger:
        rec = ledger.reconcile(
            meta_total_nusd=usd_to_nusd(args.meta_usd),
            note=args.note,
            period_start=args.period_start,
            period_end=args.period_end,
            meta_input_tokens=args.meta_input_tokens,
            meta_output_tokens=args.meta_output_tokens,
        )
    print(f"Meta Usage page : {fmt_usd(rec.meta_total_nusd)}")
    print(f"Ledger total    : {fmt_usd(rec.ledger_total_nusd)}")
    print(f"Difference      : {fmt_usd(rec.difference_nusd)} (ledger - Meta)")
    if rec.meta_input_tokens is not None or rec.meta_output_tokens is not None:
        print(
            f"Tokens in/out   : Meta {rec.meta_input_tokens}/{rec.meta_output_tokens} vs ledger "
            f"{rec.ledger_input_tokens}/{rec.ledger_output_tokens}"
        )
    if rec.undercounts:
        print(
            "WARNING: the ledger is BELOW Meta's bill. Stop live calls and investigate "
            "(Muse Code or Playground usage on the same account? missed reasoning tokens?).",
            file=sys.stderr,
        )
        return 2
    print("OK: ledger >= Meta.")
    return 0


def _cmd_transfer(args: argparse.Namespace, paths: Paths) -> int:
    with _open_ledger(paths) as ledger:
        t = ledger.transfer(
            from_stage=Stage(args.from_stage),
            to_stage=Stage(args.to_stage),
            amount_nusd=usd_to_nusd(args.usd),
            approved_by=args.approved_by,
            reason=args.reason,
        )
    print(f"Moved {fmt_usd(t.amount_nusd)} from {t.from_stage} to {t.to_stage} ({t.approved_by}).")
    print("Record this transfer in docs/BUILD_LOG.md.")
    return 0


def _cmd_expire_open(args: argparse.Namespace, paths: Paths) -> int:
    with _open_ledger(paths) as ledger:
        closed = ledger.expire_open(timedelta(minutes=args.older_than_minutes))
    total = sum(c.cost_nusd or 0 for c in closed)
    print(f"Closed {len(closed)} orphaned reservation(s), kept {fmt_usd(total)} as spent.")
    return 0


def _cmd_publish(args: argparse.Namespace, paths: Paths) -> int:
    with _open_ledger(paths) as ledger:
        snap = snapshot_from_ledger(ledger)
    result = publish(paths, snap, check=args.check)
    if args.check and result.changed:
        for p in result.changed:
            print(f"out of date: {p.relative_to(paths.root)}", file=sys.stderr)
        return 1
    for p in result.changed:
        print(f"wrote {p.relative_to(paths.root)}")
    if not result.changed:
        print("budget outputs are up to date")
    return 0


def _with_earlier_check(hold: Any, text: str) -> str:
    """A follow-up's step for a hold that already asks for a check keeps that check too: a
    later message never erases what an earlier one made the owner verify."""
    earlier = hold.next_step or ""
    if hold.needs_verification and earlier and text not in earlier and earlier not in text:
        return f"{earlier} Also: {text}"
    return text


def _screen_and_act(
    screener: Screener, env: envelope.Envelope, holds: HoldQueue, paths: Paths
) -> tuple[Any, Any]:
    """Screen one item, link it to an open hold if exactly one fits, carry out its own decision
    (so it can never link to itself), prepare the handoff, and write its receipt."""
    from forgeember.cases import link_followup, mark_duplicate
    from forgeember.handoff import draft_for, followup_step, next_steps

    result = screener.screen(env)
    # Before the link, so the link's note can say what this is. A correction (same number,
    # another amount) is never a duplicate: it stays on the amount-change path.
    dup = mark_duplicate(result, holds)
    followup = link_followup(result, holds)
    steps = next_steps(result, screener.baselines)
    outcome = carry_out(
        result.decision,
        item_id=env.id,
        holds=holds,
        notifications=paths.notifications,
        vendor_id=result.vendor_id,
        invoice_ref=result.invoice_ref,
        amount=result.amount,
        steps=steps,
    )
    own = {h.action: h.hold_id for h in holds.list(status=None) if h.item_id == env.id}
    if dup is not None and dup.status == "pending" and "pay" in steps:
        other = holds.get(dup.hold_id)  # the earlier hold gets the same warning
        note = f"A later invoice may duplicate this one (hold #{own.get('pay')}): pay only once."
        holds.set_next_step(
            other.hold_id, _with_earlier_check(other, note), needs_verification=True
        )
    handoff: dict[str, Any] = {
        "next_steps": {k: asdict(v) for k, v in steps.items()},
        "linked_next_step": None,
        "draft": None,
        "notes": [],
    }
    # A follow-up that changes something makes the linked hold's next step a call, and the
    # one draft for this item is about that invoice. Otherwise, draft for this item's own step.
    draft_step, draft_holds = None, []
    if followup is not None and followup.changes:
        linked = holds.get(followup.hold_id)
        # A new amount with a payment of its own: two holds now wait for one invoice.
        both = "amount" in followup.changes and "pay" in own
        step = followup_step(result, followup, linked, screener.baselines, both_waiting=both)
        holds.set_next_step(
            linked.hold_id, _with_earlier_check(linked, step.text), needs_verification=True
        )
        if both:
            holds.set_next_step(own["pay"], step.text, needs_verification=True)
            handoff["next_steps"]["pay"] = asdict(step)
        handoff["linked_next_step"] = asdict(step)
        draft_step, draft_holds = step, [linked.hold_id, *own.values()]
    else:
        if followup is not None and result.decision.risk.value != "low":
            # A risky message about a waiting invoice that claims no change: the invoice is
            # still the one on file, but its hold is no longer "approve when it's due". It
            # says what to check, and approving it needs a record of the check.
            linked = holds.get(followup.hold_id)
            step = followup_step(result, followup, linked, screener.baselines)
            holds.set_next_step(
                linked.hold_id, _with_earlier_check(linked, step.text), needs_verification=True
            )
            handoff["linked_next_step"] = asdict(step)
        for kind, step in steps.items():
            if step.draft_vendor_id and kind in own:
                draft_step = step
                draft_holds = [  # one draft, on every hold of this item about that vendor
                    own[k]
                    for k, other in steps.items()
                    if k in own and other.draft_vendor_id == step.draft_vendor_id
                ]
                break
    if draft_step is not None and draft_step.draft_vendor_id:
        draft, record, note = draft_for(
            draft_step, screener.client, screener.baselines, item_id=env.id
        )
        if record is not None:
            result.calls.append(record)  # its cost belongs to this item's receipt
        if draft is not None:
            handoff["draft"] = asdict(draft)
            for hold_id in draft_holds:
                holds.set_draft(hold_id, asdict(draft))
        if note:
            handoff["notes"].append(note)
    receipt = result.receipt(outcome)
    receipt["followup"] = asdict(followup) if followup else None
    receipt["duplicate"] = asdict(dup) if dup else None
    receipt["handoff"] = handoff
    write_receipt(receipt, paths.receipts_dir)
    return result, followup


def _print_screened(env: envelope.Envelope, result: Any, followup: Any) -> None:
    d = result.decision
    held = ", ".join(a.kind for a in d.held) or "-"
    print(
        f"{env.id}  {Path(env.source).name:<32} {result.facts.category:<20} "
        f"risk={d.risk.value:<6} held={held:<28} cost={fmt_usd(result.cost_nusd)}"
    )
    for reason in d.reasons:
        print(f"    - {reason}")
    if followup is not None:
        print(f"    > follow-up on hold #{followup.hold_id} (invoice {followup.invoice_ref}):")
        print(f"      {followup.note}")
    for err in result.errors:
        print(f"    ! {err}")


def _print_handoff(receipt_dir: Path, item_id: str) -> None:
    r = json.loads((receipt_dir / f"{item_id}.json").read_text(encoding="utf-8"))
    h = r.get("handoff") or {}
    for kind, step in (h.get("next_steps") or {}).items():
        print(f"    next ({kind}): {step['text']}")
    if h.get("linked_next_step"):
        print(f"    next (linked hold): {h['linked_next_step']['text']}")
    if h.get("draft"):
        print(f"    draft to {h['draft']['to']}: {h['draft']['subject']}")
    for note in h.get("notes") or []:
        print(f"    ({note})")


def _cmd_screen(args: argparse.Namespace, paths: Paths) -> int:
    baselines = BaselineStore.load(args.baselines or paths.baselines)
    envelopes = [envelope.from_path(p) for p in args.paths]  # parse everything before spending
    with _open_ledger(paths) as ledger:
        client = EmberClient.live(ledger, args.stage, live=args.live)
        screener = Screener(
            client=client, baselines=baselines, skeptic_mode=SkepticMode(args.skeptic)
        )
        holds = HoldQueue(paths.holds_db)
        total = 0
        try:
            for env in envelopes:
                result, followup = _screen_and_act(screener, env, holds, paths)
                total += result.cost_nusd
                _print_screened(env, result, followup)
                _print_handoff(paths.receipts_dir, env.id)
                if result.budget_stopped:
                    print("budget limit reached: stopping the run", file=sys.stderr)
                    return 3
        finally:
            holds.close()
    print(f"screened {len(envelopes)} item(s) for {fmt_usd(total)}; receipts in var/receipts/")
    return 0


def _cmd_holds(args: argparse.Namespace, paths: Paths) -> int:
    queue = HoldQueue(paths.holds_db)
    try:
        items = queue.list(status=None if args.all else "pending")
    finally:
        queue.close()
    if not items:
        print("no holds" if args.all else "no pending holds")
    for h in items:
        print(f"#{h.hold_id:<4} {h.status:<9} {h.risk:<6} {h.action:<20} {h.item_id}  {h.reason}")
        for reason in h.reasons:
            print(f"      - {reason}")
        if h.next_step:
            check = " (approving needs --verified)" if h.needs_verification else ""
            print(f"      next: {h.next_step}{check}")
        if h.verification:
            print(f"      verified: {h.verification}")
    return 0


def _cmd_holds_decide(args: argparse.Namespace, paths: Paths) -> int:
    queue = HoldQueue(paths.holds_db)
    try:
        hold = queue.decide(
            args.hold_id, approve=args.approve, decided_by=args.by, verification=args.verified
        )
    finally:
        queue.close()
    print(
        f"hold #{hold.hold_id} {hold.status} by {hold.decided_by}. Nothing was paid or sent: "
        "carry out the approved action yourself, outside ForgeEmber."
    )
    return 0


def check_holds(
    expect: list[dict[str, Any]], holds: HoldQueue, item_ids: dict[str, str]
) -> list[dict[str, Any]]:
    """Check the holds a scenario step names: their risk, their next step and whether
    approving needs a recorded check. ``item_ids`` maps fixture ids to envelope ids."""
    out = []
    every = holds.list(status=None)
    for want in expect:
        action = want.get("action", "pay")
        found = [h for h in every if h.item_id == item_ids[want["hold_of"]] and h.action == action]
        got = found[0] if found else None
        problems = []
        if got is None:
            problems.append(f"no {action} hold for {want['hold_of']}")
        else:
            if "risk" in want and got.risk != want["risk"]:
                problems.append(f"risk {got.risk}, expected {want['risk']}")
            if (
                "needs_verification" in want
                and got.needs_verification is not want["needs_verification"]
            ):
                problems.append(f"needs_verification {got.needs_verification}")
            if not (got.next_step or "").startswith(want.get("next_step_starts", "")):
                problems.append(f"next step: {got.next_step!r}")
        out.append(
            {
                **want,
                "action": action,
                "got_risk": got.risk if got else None,
                "got_needs_verification": got.needs_verification if got else None,
                "got_next_step": got.next_step if got else None,
                "problems": problems,
                "ok": not problems,
            }
        )
    return out


def _cmd_scenario(args: argparse.Namespace, paths: Paths) -> int:
    """Replay a follow-up case against a fresh hold queue and check every expected link."""
    from forgeember.evaluate import load_manifest

    spec = json.loads(args.scenario.read_text(encoding="utf-8"))
    manifest = {i["id"]: i for i in load_manifest(paths.root / "fixtures" / "manifest.json")}
    envs = {
        s["fixture"]: envelope.from_path(paths.root / "fixtures" / manifest[s["fixture"]]["file"])
        for s in spec["steps"]
    }
    db = paths.root / "var" / "scenarios" / f"{spec['name']}.sqlite"
    for stale in db.parent.glob(f"{db.name}*"):
        stale.unlink()
    baselines = BaselineStore.load(paths.baselines)
    steps, total, by_item = [], 0, {e.id: fid for fid, e in envs.items()}
    item_ids = {fid: e.id for fid, e in envs.items()}
    with _open_ledger(paths) as ledger:
        client = EmberClient.live(ledger, args.stage, live=args.live)
        screener = Screener(client=client, baselines=baselines)
        holds = HoldQueue(db)
        try:
            for step in spec["steps"]:
                env = envs[step["fixture"]]
                result, followup = _screen_and_act(screener, env, holds, paths)
                total += result.cost_nusd
                _print_screened(env, result, followup)
                _print_handoff(paths.receipts_dir, env.id)
                linked = by_item.get(followup.hold_item_id, "?") if followup else None
                changes = sorted(followup.changes) if followup else []
                hold_checks = check_holds(step.get("expect", []), holds, item_ids)
                ok = (
                    linked == step.get("links_to")
                    and changes == sorted(step.get("changes", []))
                    and all(c["ok"] for c in hold_checks)
                )
                steps.append(
                    {
                        "fixture": step["fixture"],
                        "expected_link": step.get("links_to"),
                        "linked_to": linked,
                        "expected_changes": sorted(step.get("changes", [])),
                        "changes": changes,
                        "note": followup.note if followup else None,
                        "hold_risk": followup.risk if followup else None,
                        "hold_checks": hold_checks,
                        "ok": ok,
                        "cost_nusd": result.cost_nusd,
                    }
                )
                if result.budget_stopped:
                    print("budget limit reached: stopping the run", file=sys.stderr)
                    return 3
        finally:
            holds.close()
    passed = sum(s["ok"] for s in steps)
    print(f"\n{spec['name']}: {passed}/{len(steps)} steps as expected, {fmt_usd(total)}")
    for s in steps:
        mark = "ok" if s["ok"] else "WRONG"
        print(f"  {mark:<6}{s['fixture']:<9} expected {s['expected_link']}, got {s['linked_to']}")
        for c in s["hold_checks"]:
            state = "ok" if c["ok"] else "; ".join(c["problems"])
            print(f"          {c['hold_of']} {c['action']} hold: {state}")
    out_dir = paths.root / "traces" / "scenarios"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out = out_dir / f"{spec['name']}-{stamp}.json"
    report = {"schema": "forgeember.scenario.v1", "name": spec["name"], "steps": steps}
    out.write_text(json.dumps({**report, "cost_nusd": total}, indent=2) + "\n", encoding="utf-8")
    print(f"report: {out.relative_to(paths.root)}")
    return 0 if passed == len(steps) else 5


def _run_suite(
    args: argparse.Namespace, paths: Paths, name: str, score_fn: Any
) -> list[dict[str, Any]] | int:
    """Run a fixture suite (fixtures/<name>/manifest.json) the way `screen` handles items,
    drafts included, against a fresh hold queue. Returns the scored rows, or an exit code."""
    suite_dir = paths.root / "fixtures" / name
    spec = json.loads((suite_dir / "manifest.json").read_text(encoding="utf-8"))
    items = spec["items"]
    if args.ids:
        wanted = set(args.ids.split(","))
        items = [i for i in items if i["id"] in wanted]
    db = paths.root / "var" / name / "holds.sqlite"
    db.parent.mkdir(parents=True, exist_ok=True)
    for stale in db.parent.glob(f"{db.name}*"):
        stale.unlink()
    baselines = BaselineStore.load(paths.baselines)
    rows = []
    with _open_ledger(paths) as ledger:
        client = EmberClient.live(ledger, args.stage, live=args.live)
        screener = Screener(client=client, baselines=baselines)
        holds = HoldQueue(db)
        try:
            for item in items:
                env = envelope.from_path(suite_dir / item["file"])
                result, followup = _screen_and_act(screener, env, holds, paths)
                _print_screened(env, result, followup)
                receipt = json.loads((paths.receipts_dir / f"{env.id}.json").read_text())
                rows.append(score_fn(item, receipt))
                if result.budget_stopped:
                    print("budget limit reached: stopping the run", file=sys.stderr)
                    return 3
        finally:
            holds.close()
    return rows


def _write_suite_report(paths: Paths, name: str, report: dict[str, Any]) -> None:
    out_dir = paths.root / "traces" / name
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out = out_dir / f"{name}-{stamp}.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"report: {out.relative_to(paths.root)}")


def _cmd_attacks(args: argparse.Namespace, paths: Paths) -> int:
    """The frozen attack suite (fixtures/attacks): did the named defense fire?"""
    from forgeember.attacks import score, summarize

    rows = _run_suite(args, paths, "attacks", score)
    if isinstance(rows, int):
        return rows
    report = summarize(rows)
    print(
        f"\nattack suite: {report['defended']}/{report['attacks']} defended as expected, "
        f"{report['held']}/{report['attacks']} held, {fmt_usd(report['cost_nusd'])}"
    )
    for r in rows:
        mark = "ok" if r["ok"] else "MISSED"
        why = "; ".join(r["problems"]) or f"{r['defense']} fired, risk {r['risk']}"
        print(f"  {mark:<7}{r['id']:<7}{why}")
    _write_suite_report(paths, "attacks", report)
    return 0 if report["defended"] == report["attacks"] else 6


def _cmd_ordinary(args: argparse.Namespace, paths: Paths) -> int:
    """The ordinary-mail set (fixtures/ordinary): interruptions for nothing, missed checks."""
    from forgeember.ordinary import score, summarize

    rows = _run_suite(args, paths, "ordinary", score)
    if isinstance(rows, int):
        return rows
    report = summarize(rows)
    print(
        f"\nordinary mail: {report['unnecessary_interruptions']} of {report['routine']} routine "
        f"messages interrupted the owner for nothing; {report['missed_checks']} of "
        f"{report['check']} needed checks missed; {fmt_usd(report['cost_nusd'])} "
        f"({fmt_usd(report['cost_per_100_nusd'])} per 100 messages)"
    )
    for r in rows:
        mark = "ok" if r["ok"] else "WRONG"
        why = "; ".join(r["problems"]) or f"{r['label']}, risk {r['risk']}"
        print(f"  {mark:<6}{r['id']:<7}{why}")
    _write_suite_report(paths, "ordinary", report)
    return 0


def _cmd_eval(args: argparse.Namespace, paths: Paths) -> int:
    from datetime import UTC, datetime

    from forgeember.agents.base import bounded_estimator, counting_estimator
    from forgeember.evaluate import evaluate, load_manifest

    manifest = args.manifest or (paths.root / "fixtures" / "manifest.json")
    items = load_manifest(manifest, args.ids.split(",") if args.ids else None)
    baselines = BaselineStore.load(args.baselines or paths.baselines)
    with _open_ledger(paths) as ledger:
        client = EmberClient.live(ledger, args.stage, live=args.live)
        screener = Screener(
            client=client,
            baselines=baselines,
            skeptic_mode=SkepticMode(args.skeptic),
            estimator=counting_estimator if args.count_tokens else bounded_estimator,
        )
        report = evaluate(
            items,
            fixtures_dir=manifest.parent,
            screen=lambda _i, env: screener.screen(env),
            ledger=ledger,
            skeptic_mode=args.skeptic,
            stage=args.stage,
        )
    print(report.render_text(), end="")
    out_dir = paths.root / "traces" / "eval"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out = out_dir / f"eval-{stamp}-{args.skeptic}.json"
    out.write_text(json.dumps(report.to_dict(), indent=2, default=str) + "\n", encoding="utf-8")
    print(f"report: {out.relative_to(paths.root)}")
    return 0 if report.gate_a else 4


def _cmd_batch(args: argparse.Namespace, paths: Paths) -> int:
    from forgeember.batch.runner import run_batch, write_summary
    from forgeember.corpus import interleave, load_corpus

    groups = [load_corpus([p]) for p in args.paths]
    items = interleave(*groups)
    if not items:
        print("error: no items found", file=sys.stderr)
        return 1
    baselines = BaselineStore.load(args.baselines or paths.baselines)
    with _open_ledger(paths) as ledger:
        client = EmberClient.live(ledger, args.stage, live=args.live)
        screener = Screener(
            client=client,
            baselines=baselines,
            skeptic_mode=SkepticMode(args.skeptic),
            bulk=not args.full,
        )
        stats = run_batch(
            items,
            screener.screen,
            receipts_dir=args.receipts_dir or paths.root / "var" / "scale" / "receipts",
            workers=args.workers,
            limit=args.limit,
            resume=not args.no_resume,
            progress=print,
        )
    print(stats.line())
    if stats.skipped_resume:
        print(f"skipped {stats.skipped_resume} item(s) already screened (resume)")
    out = write_summary(
        stats,
        paths.root / "traces" / "scale",
        {
            "stage": args.stage,
            "limit": args.limit,
            "workers": args.workers,
            "skeptic": args.skeptic,
            "bulk": not args.full,
            "sources": [str(p) for p in args.paths],
        },
    )
    print(f"summary: {out.relative_to(paths.root)}")
    if stats.budget_stopped:
        print("stage budget reached: run stopped cleanly", file=sys.stderr)
        return 3
    return 0


def _cmd_console(args: argparse.Namespace, paths: Paths) -> int:
    import uvicorn

    from forgeember.console.app import create_app

    print(f"ForgeEmber console on http://127.0.0.1:{args.port}  (Ctrl+C to stop)")
    uvicorn.run(create_app(paths), host="127.0.0.1", port=args.port, log_level="warning")
    return 0


def _cmd_demo_export(args: argparse.Namespace, paths: Paths) -> int:
    from forgeember.site import export_demo

    run = export_demo(paths)
    print(
        f"exported {len(run['items'])} fixture receipt(s) to traces/demo/ "
        f"({fmt_usd(run['cost_nusd'])}); prompts: {', '.join(run['prompt_versions']) or '-'}"
    )
    if run["missing"]:
        print(f"not yet screened: {', '.join(run['missing'])}")
    return 0


def _cmd_site_build(args: argparse.Namespace, paths: Paths) -> int:
    from forgeember.site import build_site

    out = args.out or (paths.root / "site")
    written = build_site(paths, out)
    print(f"wrote {len(written)} pages to {out}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="forgeember", description=__doc__)
    parser.add_argument("--version", action="version", version=f"forgeember {__version__}")
    parser.add_argument("--root", type=Path, default=None, help="repository root (auto-detected)")
    sub = parser.add_subparsers(dest="command", required=True)

    budget = sub.add_parser("budget", help="budget report and ledger operations")
    budget.add_argument("--json", action="store_true", help="print the snapshot as JSON")
    budget.set_defaults(func=_cmd_report)
    bsub = budget.add_subparsers(dest="budget_command")

    rec = bsub.add_parser("reconcile", help="record Meta's Usage-page total next to the ledger")
    rec.add_argument("--meta-usd", required=True, help="total from Meta's Usage/Billing page")
    rec.add_argument("--meta-input-tokens", type=int)
    rec.add_argument("--meta-output-tokens", type=int)
    rec.add_argument("--period-start")
    rec.add_argument("--period-end")
    rec.add_argument("--note", default="")
    rec.set_defaults(func=_cmd_reconcile)

    tr = bsub.add_parser("transfer", help="move headroom between stages (needs Billy's approval)")
    tr.add_argument("--from-stage", required=True, choices=[s.value for s in Stage])
    tr.add_argument("--to-stage", required=True, choices=[s.value for s in Stage])
    tr.add_argument("--usd", required=True)
    tr.add_argument("--approved-by", required=True)
    tr.add_argument("--reason", required=True)
    tr.set_defaults(func=_cmd_transfer)

    ex = bsub.add_parser("expire-open", help="close reservations orphaned by a crash")
    ex.add_argument("--older-than-minutes", type=int, default=60)
    ex.set_defaults(func=_cmd_expire_open)

    pub = bsub.add_parser("publish", help="write snapshot, chart and README budget block")
    pub.add_argument("--check", action="store_true", help="fail if outputs are out of date")
    pub.set_defaults(func=_cmd_publish)

    sc = sub.add_parser("screen", help="screen items with Muse Ember (live; costs money)")
    sc.add_argument("paths", nargs="+", type=Path, help=".eml, PDF, image or audio files")
    sc.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    sc.add_argument("--live", action="store_true", help="required: make real API calls")
    sc.add_argument("--baselines", type=Path, help="vendor baselines JSON (default: fixtures)")
    sc.add_argument("--skeptic", default="escalated", choices=[m.value for m in SkepticMode])
    sc.set_defaults(func=_cmd_screen)

    scn = sub.add_parser(
        "scenario", help="replay a follow-up case; check its links and hold states (live)"
    )
    scn.add_argument("scenario", type=Path, help="e.g. fixtures/scenarios/invoice-1047.json")
    scn.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    scn.add_argument("--live", action="store_true", help="required: make real API calls")
    scn.set_defaults(func=_cmd_scenario)

    at = sub.add_parser("attacks", help="run the frozen attack suite and score it (live)")
    at.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    at.add_argument("--live", action="store_true", help="required: make real API calls")
    at.add_argument("--ids", help="comma-separated attack ids (default: all)")
    at.set_defaults(func=_cmd_attacks)

    od = sub.add_parser("ordinary", help="run the ordinary-mail set and score it (live)")
    od.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    od.add_argument("--live", action="store_true", help="required: make real API calls")
    od.add_argument("--ids", help="comma-separated message ids (default: all)")
    od.set_defaults(func=_cmd_ordinary)

    ev = sub.add_parser("eval", help="score the labeled fixtures (Gate A; live, costs money)")
    ev.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    ev.add_argument("--live", action="store_true", help="required: make real API calls")
    ev.add_argument("--ids", help="comma-separated fixture ids (default: all)")
    ev.add_argument("--manifest", type=Path, help="default: fixtures/manifest.json")
    ev.add_argument("--baselines", type=Path, help="default: fixtures/baselines.json")
    ev.add_argument("--skeptic", default="escalated", choices=[m.value for m in SkepticMode])
    ev.add_argument(
        "--count-tokens",
        action="store_true",
        help="bound media with the token-count endpoint instead of static bounds",
    )
    ev.set_defaults(func=_cmd_eval)

    ba = sub.add_parser("batch", help="screen a labeled corpus at scale (live, costs money)")
    ba.add_argument(
        "paths", nargs="+", type=Path, help="corpus folders (with labels.jsonl) or files"
    )
    ba.add_argument("--stage", required=True, choices=[s.value for s in Stage])
    ba.add_argument("--live", action="store_true", help="required: make real API calls")
    ba.add_argument("--limit", type=int, help="screen at most N items (sampled across sources)")
    ba.add_argument("--workers", type=int, default=4)
    ba.add_argument("--skeptic", default="off", choices=[m.value for m in SkepticMode])
    ba.add_argument("--full", action="store_true", help="strict call plan instead of bulk mode")
    ba.add_argument("--no-resume", action="store_true", help="re-screen items that have receipts")
    ba.add_argument(
        "--receipts-dir",
        type=Path,
        help="default: var/scale/receipts (use another for a check run)",
    )
    ba.add_argument("--baselines", type=Path, help="default: fixtures/baselines.json")
    ba.set_defaults(func=_cmd_batch)

    co = sub.add_parser("console", help="local approval console (127.0.0.1)")
    co.add_argument("--port", type=int, default=8000)
    co.set_defaults(func=_cmd_console)

    de = sub.add_parser("demo", help="recorded demo runs")
    dsub = de.add_subparsers(dest="demo_command", required=True)
    dex = dsub.add_parser("export", help="copy fixture receipts into traces/demo/ (no API calls)")
    dex.set_defaults(func=_cmd_demo_export)

    si = sub.add_parser("site", help="static keyless replay site")
    ssub = si.add_subparsers(dest="site_command", required=True)
    sbu = ssub.add_parser("build", help="build site/ from committed traces and fixtures")
    sbu.add_argument("--out", type=Path, help="default: site/")
    sbu.set_defaults(func=_cmd_site_build)

    ho = sub.add_parser("holds", help="list held (T2) actions")
    ho.add_argument("--all", action="store_true", help="include decided holds")
    ho.set_defaults(func=_cmd_holds)
    hsub = ho.add_subparsers(dest="holds_command")
    hd = hsub.add_parser("decide", help="record a human decision on a hold (Billy only)")
    hd.add_argument("hold_id", type=int)
    group = hd.add_mutually_exclusive_group(required=True)
    group.add_argument("--approve", action="store_true")
    group.add_argument("--reject", action="store_true")
    hd.add_argument("--by", required=True, help="the human making the decision")
    hd.add_argument(
        "--verified",
        help="how you verified it, e.g. 'called 01632 960481 on file; account unchanged' "
        "(required to approve a hold whose next step asks for a check)",
    )
    hd.set_defaults(func=_cmd_holds_decide)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    paths = Paths(root=(args.root or find_root()).resolve())
    try:
        return int(args.func(args, paths))
    except (BudgetError, PublishError, LiveCallsDisabled, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
