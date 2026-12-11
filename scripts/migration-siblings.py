#!/usr/bin/env python3
"""Fail when open PR heads and main disagree on a migration blob.

Reads GitHub with GITHUB_TOKEN. It does not check out those heads. An API
error fails the process.
"""

from __future__ import annotations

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
    token = os.environ.get("GITHUB_TOKEN", "").strip() or os.environ.get("GH_TOKEN", "").strip()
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


def migration_blobs(repo: str, ref: str) -> dict[int, dict[str, list[str]]]:
    """version -> blob -> filenames at ref. One version may hold two blobs."""
    payload = api(f"{API}/repos/{repo}/contents/supabase/migrations?ref={ref}")
    if isinstance(payload, dict):
        payload = [payload]
    if not isinstance(payload, list):
        fail(f"refuse: GitHub API returned an unexpected migrations tree for {ref}")
    found: dict[int, dict[str, list[str]]] = {}
    for item in payload:
        if not isinstance(item, dict) or item.get("type") != "file":
            continue
        name = str(item.get("name", ""))
        blob = str(item.get("sha", ""))
        match = PREFIX.match(name)
        if not match or not blob:
            fail(f"refuse: malformed migration filename on {ref}: {name}")
        number = int(match.group(1))
        found.setdefault(number, {}).setdefault(blob, []).append(name)
    return found


def conflicts(sources: list[tuple[str, dict[int, dict[str, list[str]]]]]) -> list[str]:
    """Lines naming each version whose blobs disagree, and the PRs that hold them."""
    grouped: dict[int, dict[str, list[str]]] = {}
    for label, tree in sources:
        for number, blobs in tree.items():
            for blob in blobs:
                bucket = grouped.setdefault(number, {}).setdefault(blob, [])
                if label not in bucket:
                    bucket.append(label)
    lines: list[str] = []
    for number, blobs in sorted(grouped.items()):
        if len(blobs) < 2:
            continue
        lines.append(f"refuse: version {number:04d} maps to more than one blob")
        for blob, labels in sorted(blobs.items()):
            for label in labels:
                lines.append(f"  {blob} {label}")
    return lines


def main() -> int:
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    if not repo or "/" not in repo:
        fail("refuse: GITHUB_REPOSITORY is empty")
    main_ref = api(f"{API}/repos/{repo}/commits/main")
    if not isinstance(main_ref, dict) or not main_ref.get("sha"):
        fail("refuse: GitHub API did not return the main commit")
    sources: list[tuple[str, dict[int, dict[str, list[str]]]]] = [
        ("main", migration_blobs(repo, str(main_ref["sha"])))
    ]
    for pull in open_pulls(repo):
        number = pull.get("number")
        head = pull.get("head") if isinstance(pull.get("head"), dict) else {}
        sha = str(head.get("sha", ""))
        branch = str(head.get("ref", ""))
        if not sha or number is None:
            fail("refuse: GitHub API returned a pull request without a head sha")
        sources.append((f"#{number} {branch}", migration_blobs(repo, sha)))
    found = conflicts(sources)
    if found:
        print("\n".join(found), file=sys.stderr)
        return 1
    print(f"migration siblings: {len(sources) - 1} open pull requests agree with main")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
