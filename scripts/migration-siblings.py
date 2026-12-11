#!/usr/bin/env python3
"""Fail when open PR heads and main disagree on a migration blob.

Reads GitHub with GITHUB_TOKEN. It does not check out those heads. An API
error fails the process.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import sys
import urllib.error
import urllib.request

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
                failures.append(
                    f"refuse: version {number:04d} on {label} blob {blob} "
                    f"collides with {other_label} blob {other_entry[0]}"
                )
    return failures, infos


def self_test() -> int:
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
    _failures_for(current, heads)
    for label, _sha, base_sha, head_tree in heads:
        if current and not label.startswith(f"#{current} "):
            continue
        others = [(other, tree) for other, _s, _b, tree in heads if other != label]
        found, notes = judge(label, head_tree, tree_at(repo, base_sha), main_tree, others)
        failures.extend(found)
        infos.extend(notes)
    for line in infos:
        print(line)
    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print(f"migration siblings: {len(heads)} open pull requests checked")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
