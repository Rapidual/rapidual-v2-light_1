#!/usr/bin/env python3
"""Fail when open PR heads and main disagree on a migration blob.

Reads GitHub with GITHUB_TOKEN. It does not check out those heads. An API
error fails the process.
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

from migration_order import normalize_sql

PREFIX = re.compile(r"^(\d+)_.+\.sql$")
API = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


def api(url: str) -> object:
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if not token:
        fail("refuse: GITHUB_TOKEN is empty")
    request = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "rapidual-migration-siblings",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        fail(f"refuse: GitHub API {exc.code} for {url.split('?', 1)[0]}")
    except urllib.error.URLError as exc:
        fail(f"refuse: GitHub API request failed: {exc.reason}")
    return None


def open_pulls(repo: str) -> list[dict]:
    pulls: list[dict] = []
    page = 1
    while True:
        batch = api(f"{API}/repos/{repo}/pulls?state=open&per_page=100&page={page}")
        if not isinstance(batch, list):
            fail("refuse: GitHub API returned an unexpected pull list")
        if not batch:
            return pulls
        pulls.extend(item for item in batch if isinstance(item, dict))
        if len(batch) < 100:
            return pulls
        page += 1


# version -> (blob, mode, filename)
Tree = dict[int, tuple[str, str, str]]


def migrations_from_entries(entries: list[dict]) -> Tree:
    """Keep .sql migrations. README.md and .gitkeep are ignored."""
    found: Tree = {}
    for entry in entries:
        if entry.get("type") not in (None, "blob"):
            continue
        path = str(entry.get("path") or entry.get("name") or "")
        name = path.rsplit("/", 1)[-1]
        if not name.endswith(".sql"):
            continue
        match = PREFIX.match(name)
        blob = str(entry.get("sha", ""))
        if not match or not blob:
            fail(f"refuse: malformed migration filename: {name}")
        found[int(match.group(1))] = (blob, str(entry.get("mode", "")), name)
    return found


def tree_from_payload(commit: str, payload: object) -> Tree:
    if not isinstance(payload, dict) or not isinstance(payload.get("tree"), list):
        fail(f"refuse: GitHub API returned an unexpected tree for {commit}")
    if payload.get("truncated") is True:
        fail(f"refuse: GitHub tree for {commit} is truncated")
    rows = [
        item
        for item in payload["tree"]
        if isinstance(item, dict) and str(item.get("path", "")).startswith("supabase/migrations/")
    ]
    return migrations_from_entries(rows)


def tree_at(repo: str, commit: str) -> Tree:
    commit_obj = api(f"{API}/repos/{repo}/git/commits/{commit}")
    if not isinstance(commit_obj, dict) or not isinstance(commit_obj.get("tree"), dict):
        fail(f"refuse: GitHub API did not return a tree for {commit}")
    tree_sha = str(commit_obj["tree"].get("sha", ""))
    if not tree_sha:
        fail(f"refuse: GitHub API did not return a tree for {commit}")
    payload = api(f"{API}/repos/{repo}/git/trees/{tree_sha}?recursive=1")
    return tree_from_payload(commit, payload)


def is_release(label: str) -> bool:
    """Labels are "#<number> <branch>"."""
    return label.partition(" ")[2].startswith("release/")


def judge(
    label: str,
    head: Tree,
    base: Tree,
    main: Tree,
    others: list[tuple[str, Tree]],
) -> tuple[list[str], list[str]]:
    """Authored blob collisions fail. Stale copies and mode-only edits are info."""
    failures: list[str] = []
    infos: list[str] = []
    for number, (blob, mode, name) in sorted(head.items()):
        base_entry = base.get(number)
        if base_entry and base_entry[0] == blob and base_entry[1] != mode:
            infos.append(f"info: mode-only change {number:04d} {name} on {label}")
        authored = base_entry is None or base_entry[0] != blob
        main_entry = main.get(number)
        if not authored:
            if main_entry and main_entry[0] != blob:
                infos.append(f"info: stale inherited {number:04d} {name} on {label}")
            continue
        if main_entry and main_entry[0] != blob:
            failures.append(
                f"refuse: version {number:04d} on {label} blob {blob} collides with main blob {main_entry[0]}"
            )
        for other_label, other in others:
            other_entry = other.get(number)
            if other_entry and other_entry[0] != blob:
                # A release has first claim on its numbers. The other pull request
                # still fails its own check, and has to renumber once the release is in.
                if is_release(label) and not is_release(other_label):
                    infos.append(f"info: {other_label} has to renumber {number:04d} after {label}")
                    continue
                failures.append(
                    f"refuse: version {number:04d} on {label} blob {blob} "
                    f"collides with {other_label} blob {other_entry[0]}"
                )
    return failures, infos


def blob_text(repo: str, sha: str) -> str:
    payload = api(f"{API}/repos/{repo}/git/blobs/{sha}")
    if not isinstance(payload, dict) or payload.get("encoding") != "base64":
        fail(f"refuse: GitHub API did not return migration blob {sha}")
    return base64.b64decode(str(payload.get("content", ""))).decode("utf-8", "replace")


def contains(repo: str, older: str, newer: str) -> bool:
    """True when `newer` already has every commit of `older`."""
    payload = api(f"{API}/repos/{repo}/compare/{older}...{newer}")
    if not isinstance(payload, dict) or payload.get("status") not in ("ahead", "behind", "identical", "diverged"):
        fail(f"refuse: GitHub API did not compare {older} and {newer}")
    return payload["status"] in ("ahead", "identical")


def separate(repo: str, current: str, heads: list[tuple[str, str, str, Tree]], contained=contains) -> list[tuple[str, str, str, Tree]]:
    """
    The current pull request, and the open ones that are neither inside it nor
    built on top of it. A release branch holds the pull requests it merged, so
    their migrations are the same ones, renumbered. They can't collide with
    themselves, and they stay open until the founder merges the release.
    """
    mine = next(head for head in heads if head[0].startswith(f"#{current} "))
    return [mine] + [
        head for head in heads
        if head[0] != mine[0] and not contained(repo, head[1], mine[1]) and not contained(repo, mine[1], head[1])
    ]


def sql_across_pulls(items: list[tuple[str, int, str, str]], current: str = "") -> list[str]:
    """Duplicate or overlapping SQL on two open pull requests, any version numbers. With `current`, only its own."""
    ours = f"#{current} " if current else ""
    prepared: list[tuple[str, int, str, str]] = []
    for label, number, name, text in items:
        normalized = normalize_sql(text)
        if normalized:
            prepared.append((label, number, name, normalized))
    failures: list[str] = []
    seen: dict[str, tuple[str, int, str]] = {}
    for label, number, name, normalized in prepared:
        prior = seen.get(normalized)
        # The same version on a stacked pull request is one migration, not two.
        if prior and prior[0] != label and prior[1] != number and (not ours or prior[0].startswith(ours) or label.startswith(ours)):
            failures.append(
                "refuse: duplicate SQL across pull requests (comments ignored): "
                f"{prior[0]} {prior[2]} == {label} {name}"
            )
        elif prior is None:
            seen[normalized] = (label, number, name)
    for index, left in enumerate(prepared):
        for right in prepared[index + 1 :]:
            if left[0] == right[0] or left[1] == right[1] or left[3] == right[3]:
                continue
            if ours and not left[0].startswith(ours) and not right[0].startswith(ours):
                continue
            if len(left[3]) <= len(right[3]):
                short, long = left, right
            else:
                short, long = right, left
            if len(short[3]) >= 40 and short[3] in long[3]:
                failures.append(
                    "refuse: overlapping SQL across pull requests (comments ignored): "
                    f"{short[0]} {short[2]} overlaps {long[0]} {long[2]}"
                )
    return failures


def open_pr_check_missing(workflow: str) -> str | None:
    """The workflow must still run the checker with PR_NUMBER, not only the unit test."""
    runs = [
        line
        for line in workflow.splitlines()
        if "scripts/migration-siblings.py" in line and "--self-test" not in line
    ]
    if "PR_NUMBER:" not in workflow or not runs:
        return "refuse: migration-siblings workflow lost the open pull request check"
    return None


def self_test() -> int:
    # A release keeps its numbers. Everyone else, and a second release, still fails.
    ours = {50: ("release", "100644", "0050_a.sql")}
    theirs = {50: ("other", "100644", "0050_b.sql")}
    failures, infos = judge("#2 release/1.1", ours, {}, {}, [("#1 feature", theirs)])
    if failures or not any("has to renumber 0050" in line for line in infos):
        fail(f"a release lost its number: {failures!r} {infos!r}")
    if not judge("#1 feature", theirs, {}, {}, [("#2 release/1.1", ours)])[0]:
        fail("a pull request that collides with a release was let through")
    if not judge("#2 release/1.1", ours, {}, {}, [("#3 release/1.2", theirs)])[0]:
        fail("two releases sharing a number were let through")
    if not judge("#2 release/1.1", ours, {}, {50: ("main", "100644", "0050_c.sql")}, [])[0]:
        fail("a release that collides with main was let through")

    stale_head = {6: ("inherit", "100644", "0006_impact.sql")}
    stale_base = {6: ("inherit", "100644", "0006_impact.sql")}
    stale_main = {6: ("mainblob", "100644", "0006_impact.sql")}
    failures, infos = judge("#14 branch", stale_head, stale_base, stale_main, [])
    if failures or not any("stale inherited" in line for line in infos):
        fail(f"stale copy was flagged: {failures!r} {infos!r}")
    authored = {26: ("new", "100644", "0026_x.sql")}
    others = [("#42 other", {26: ("other", "100644", "0026_y.sql")})]
    failures, _infos = judge("#40 me", authored, {}, {}, others)
    if not any("#42 other" in line and "0026" in line for line in failures):
        fail(f"authored conflict was not flagged: {failures!r}")
    parsed = migrations_from_entries(
        [
            {"type": "blob", "path": "supabase/migrations/README.md", "sha": "readme", "mode": "100644"},
            {"type": "blob", "path": "supabase/migrations/.gitkeep", "sha": "keep", "mode": "100644"},
            {"type": "blob", "path": "supabase/migrations/0001_init.sql", "sha": "init", "mode": "100644"},
        ]
    )
    if set(parsed) != {1}:
        fail(f"non-sql file was not ignored: {parsed!r}")
    mode_head = {1: ("same", "100755", "0001_init.sql")}
    mode_base = {1: ("same", "100644", "0001_init.sql")}
    failures, infos = judge("#1", mode_head, mode_base, mode_base, [])
    if failures or not any("mode-only" in line for line in infos):
        fail(f"mode-only change was not info: {failures!r} {infos!r}")
    truncated = io.StringIO()
    try:
        with contextlib.redirect_stderr(truncated):
            tree_from_payload("abc", {"truncated": True, "tree": []})
    except SystemExit as exc:
        if exc.code in (0, None) or "truncated" not in truncated.getvalue():
            fail(f"truncated tree was not refused: {exc.code} {truncated.getvalue()!r}")
    else:
        fail("truncated tree was accepted")
    missing = io.StringIO()
    try:
        with contextlib.redirect_stderr(missing):
            _failures_for("#99", [])
    except SystemExit as exc:
        if exc.code in (0, None) or "not in the open pull request list" not in missing.getvalue():
            fail(f"missing pull request was not refused: {exc.code} {missing.getvalue()!r}")
    else:
        fail("a pull request missing from the open list was accepted")
    copied = sql_across_pulls(
        [
            ("#62 a", 40, "0040_revoke_profiles_destructive_grants.sql", "revoke delete on public.profiles from anon;\n"),
            ("#57 b", 38, "0038_same.sql", "-- copied\nrevoke delete on public.profiles from anon;\n"),
        ]
    )
    if not any("duplicate SQL across pull requests" in line for line in copied):
        fail(f"duplicate SQL across pull requests was accepted: {copied!r}")
    shared = "create table shared_chunk (id int); select shared_chunk.id from shared_chunk;"
    overlap = sql_across_pulls(
        [
            ("#1 a", 10, "0010_a.sql", shared),
            ("#2 b", 11, "0011_b.sql", "create table other (id int);\n" + shared + "\nselect 2;\n"),
        ]
    )
    if not any("overlapping SQL across pull requests" in line for line in overlap):
        fail(f"overlapping SQL across pull requests was accepted: {overlap!r}")
    pair = [("#92 old", 47, "0047_a.sql", "select closed_dates;\n"), ("#109 release", 45, "0045_a.sql", "select closed_dates;\n")]
    if sql_across_pulls(pair, "118"):
        fail("two other pull requests failed this one")
    if not sql_across_pulls(pair, "109"):
        fail("this pull request's own duplicate was accepted")
    tree: Tree = {}
    family = [("#118 top", "c", "b", tree), ("#109 release", "b", "a", tree), ("#92 merged", "a", "0", tree), ("#200 stranger", "z", "0", tree), ("#119 stacked", "d", "c", tree)]
    order = "abcd"
    kept = separate("r", "118", family, lambda _r, old, new: old in order and new in order and order.index(old) <= order.index(new))
    if [head[0] for head in kept] != ["#118 top", "#200 stranger"]:
        fail(f"the wrong pull requests were compared: {[head[0] for head in kept]!r}")
    distinct = sql_across_pulls(
        [
            ("#1 a", 1, "0001_a.sql", "select 1;\n"),
            ("#2 b", 2, "0002_b.sql", "select 2;\n"),
        ]
    )
    if distinct:
        fail(f"distinct SQL was flagged: {distinct!r}")
    stacked = sql_across_pulls(
        [
            ("#17 a", 20, "0020_stop_coord_source.sql", "select stop_coord;\n"),
            ("#18 b", 20, "0020_stop_coord_source.sql", "select stop_coord;\n"),
        ]
    )
    if stacked:
        fail(f"the same version on two pull requests was flagged: {stacked!r}")
    workflow_path = Path(__file__).resolve().parent.parent / ".github/workflows/migration-siblings.yml"
    workflow = workflow_path.read_text()
    missing_step = open_pr_check_missing(workflow)
    if missing_step:
        fail(missing_step)
    stripped = "\n".join(
        line
        for line in workflow.splitlines()
        if "PR_NUMBER" not in line and not ("scripts/migration-siblings.py" in line and "--self-test" not in line)
    )
    if open_pr_check_missing(stripped) is None:
        fail("deleting the open pull request check from the workflow was accepted")
    source = Path(__file__).read_text()
    if "failures.extend(sql_across_pulls(authored_sql, current))" not in source:
        fail("the cross-pull-request SQL check is not called")
    print("migration-siblings self-test ok")
    return 0


def _failures_for(current: str, heads: list[tuple[str, str, str, Tree]]) -> None:
    """Fail when a requested pull request is not among the open ones."""
    if current and not any(label.startswith(f"#{current} ") for label, *_rest in heads):
        fail(f"refuse: pull request #{current} is not in the open pull request list")


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "--self-test":
        return self_test()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if not repo or "/" not in repo:
        fail("refuse: GITHUB_REPOSITORY is empty")
    current = os.environ.get("PR_NUMBER", "").strip()
    main_ref = api(f"{API}/repos/{repo}/commits/main")
    if not isinstance(main_ref, dict) or not main_ref.get("sha"):
        fail("refuse: GitHub API did not return the main commit")
    main_tree = tree_at(repo, str(main_ref["sha"]))
    pulls = open_pulls(repo)
    heads: list[tuple[str, str, str, Tree]] = []
    for pull in pulls:
        number = pull.get("number")
        head = pull.get("head") if isinstance(pull.get("head"), dict) else {}
        base = pull.get("base") if isinstance(pull.get("base"), dict) else {}
        sha = str(head.get("sha", ""))
        branch = str(head.get("ref", ""))
        base_sha = str(base.get("sha", ""))
        if not sha or not base_sha or number is None:
            fail("refuse: GitHub API returned a pull request without a head or base sha")
        heads.append((f"#{number} {branch}", sha, base_sha, tree_at(repo, sha)))
    failures: list[str] = []
    infos: list[str] = []
    authored_sql: list[tuple[str, int, str, str]] = []
    _failures_for(current, heads)
    if current:
        checked = len(heads)
        heads = separate(repo, current, heads)
        print(f"info: {checked - len(heads)} open pull requests are part of #{current}'s own history or built on it")
    for label, _sha, base_sha, head_tree in heads:
        base_tree = tree_at(repo, base_sha)
        for number, (blob, _mode, name) in head_tree.items():
            base_entry = base_tree.get(number)
            if base_entry and base_entry[0] == blob:
                continue
            authored_sql.append((label, number, name, blob_text(repo, blob)))
        if current and not label.startswith(f"#{current} "):
            continue
        others = [(other, tree) for other, _s, _b, tree in heads if other != label]
        found, notes = judge(label, head_tree, base_tree, main_tree, others)
        failures.extend(found)
        infos.extend(notes)
    failures.extend(sql_across_pulls(authored_sql, current))
    for line in infos:
        print(line)
    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print(f"migration siblings: {len(heads)} open pull requests checked")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
