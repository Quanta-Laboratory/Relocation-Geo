"""
Act on a drafted edit (branch edit/doc-<id>): publish, reject, or update text.

Env (from apply-edit.yml): ACTION=publish|reject|update|dismiss, DOC_ID, CHANGES (JSON
list of {"path": "...", "find": "...", "replace": "..."} for ACTION=update),
plus TELEGRAM_*, ANTHROPIC_API_KEY, CLOUDFLARE_API_TOKEN, GH_TOKEN (to dispatch
the deploy). Pushes use the workflow's GITHUB_TOKEN.
"""

from __future__ import annotations

import html
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import banner  # noqa: E402
import pending  # noqa: E402
from lib import SITE, action_url, preview_upload, review_url, sh, telegram  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
ACTION = os.environ.get("ACTION", "")
DOC_ID = re.sub(r"[^0-9A-Za-z-]", "", os.environ.get("DOC_ID", ""))
BRANCH = f"edit/doc-{DOC_ID}"


def git_identity() -> None:
    sh("git", "config", "user.name", "relocation-bot")
    sh("git", "config", "user.email", "bot@users.noreply.github.com")


def branch_exists() -> bool:
    return bool(sh("git", "ls-remote", "--heads", "origin", BRANCH, check=False).strip())


def checkout_branch() -> dict:
    sh("git", "fetch", "origin", BRANCH)
    sh("git", "checkout", "-B", BRANCH, f"origin/{BRANCH}")
    p = ROOT / ".edits/proposal.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


CONFLICT_RE = re.compile(r"^<<<<<<< [^\n]*\n(.*?)^=======\n(.*?)^>>>>>>> [^\n]*\n", re.S | re.M)


def merge_squash() -> None:
    """Squash-merge the edit branch. Two edits of the same page often both add a
    line to the front-matter `sources:` list; such conflicts are resolved by
    keeping both sides. Any conflict in the article body still fails."""
    import subprocess
    if subprocess.run(["git", "merge", "--squash", f"origin/{BRANCH}"]).returncode == 0:
        return
    files = [f for f in sh("git", "-C", str(ROOT), "diff", "--name-only", "--diff-filter=U").split() if f]
    for f in files:
        text = (ROOT / f).read_text(encoding="utf-8")
        fm_end = text.find("\n---", 4)
        blocks = list(CONFLICT_RE.finditer(text))
        if not f.startswith("src/content/") or not blocks or any(m.start() > fm_end for m in blocks):
            subprocess.run(["git", "reset", "--hard", "-q"])
            raise RuntimeError(f"text conflict in {f} — manual edit needed")
        (ROOT / f).write_text(CONFLICT_RE.sub(lambda m: m.group(1) + m.group(2), text), encoding="utf-8")
        sh("git", "-C", str(ROOT), "add", f)


def publish() -> int:
    prop = checkout_branch()
    git_identity()
    sh("git", "checkout", "main")
    sh("git", "pull", "--ff-only", "origin", "main")
    merge_squash()
    if prop.get("banner") and banner.insert(prop["banner"]):
        sh("git", "add", banner.REL)
    sh("git", "rm", "-r", "-q", "--cached", "--ignore-unmatch", ".edits")
    sh("rm", "-rf", ".edits")
    if pending.remove(DOC_ID):
        sh("git", "add", pending.REL)
    title = (prop.get("doc") or {}).get("title_en", "")[:200]
    sh("git", "commit", "-m", f"Content update for matsne doc {DOC_ID}\n\n{title}\n\nApproved via Telegram review.")
    sh("git", "push", "origin", "main")
    sh("git", "push", "origin", "--delete", BRANCH, check=False)
    # Pushes made with GITHUB_TOKEN don't trigger push workflows — deploy explicitly.
    sh("gh", "workflow", "run", "deploy.yml", "--ref", "main")
    pages = ", ".join(f'<a href="{SITE}/{f["lang"]}/{f["slug"]}/">{f["slug"]} ({f["lang"]})</a>'
                      for f in prop.get("files", []))
    note = "\n📌 Added to the homepage banner." if prop.get("banner") else ""
    telegram(f"✅ <b>Published</b> — document {DOC_ID}\n{pages}{note}\nThe site will update in 2–3 minutes.")
    return 0


def resolve_pending(reason: str) -> None:
    """Drop the doc from pending-updates.json on main and redeploy (banner off,
    'checked' date resumes)."""
    sh("git", "checkout", "main")
    sh("git", "pull", "--ff-only", "origin", "main")
    if pending.remove(DOC_ID) and pending.commit_to_main(f"Resolve pending update for doc {DOC_ID}: {reason} [skip ci]"):
        pending.deploy()


def reject() -> int:
    if branch_exists():
        sh("git", "push", "origin", "--delete", BRANCH)
    resolve_pending("edit rejected")
    telegram(f"❌ Edit for document {DOC_ID} rejected. Site unchanged; the 'update in progress' banner was removed.")
    return 0


def dismiss() -> int:
    if branch_exists():
        sh("git", "push", "origin", "--delete", BRANCH, check=False)
    resolve_pending("no change needed")
    telegram(f"✅ Document {DOC_ID} marked 'no change needed'. Page checked-dates update again.")
    return 0


def update() -> int:
    changes = json.loads(os.environ.get("CHANGES", "[]") or "[]")
    prop = checkout_branch()
    content_root = str((ROOT / "src/content").resolve())
    applied, problems = 0, []
    for c in changes:
        path = (ROOT / c.get("path", "")).resolve()
        if not path.is_file() or not str(path).startswith(content_root):
            problems.append(f"bad path {c.get('path')}")
            continue
        text = path.read_text(encoding="utf-8")
        if not c.get("find") or text.count(c["find"]) != 1:
            problems.append(f"{c.get('path')}: fragment not found exactly once")
            continue
        path.write_text(text.replace(c["find"], c.get("replace", ""), 1), encoding="utf-8")
        applied += 1
    if not applied:
        telegram(f"⚠️ Could not apply your edits (document {DOC_ID}): " + html.escape("; ".join(problems)))
        return 1

    for f in prop.get("files", []):
        f["after"] = (ROOT / f["path"]).read_text(encoding="utf-8")
    preview = preview_upload(f"edit-{DOC_ID}".lower())
    if preview and prop.get("files"):
        f0 = prop["files"][0]
        prop["preview_url"] = f"{preview.rstrip('/')}/{f0['lang']}/{f0['slug']}/"
    prop["problems"] = problems
    (ROOT / ".edits/proposal.json").write_text(json.dumps(prop, ensure_ascii=False, indent=1), encoding="utf-8")

    git_identity()
    sh("git", "add", "-A", "src/content", ".edits")
    sh("git", "commit", "-m", f"Edit draft updated from the review page (doc {DOC_ID})")
    sh("git", "push", "origin", BRANCH)
    sha = sh("git", "rev-parse", "HEAD").strip().splitlines()[-1]

    buttons = [[{"text": "👀 Review edit", "url": review_url(DOC_ID, sha)}]]
    if prop.get("preview_url"):
        buttons.append([{"text": "🌐 Full page", "url": prop["preview_url"]}])
    buttons.append([{"text": "✅ Publish", "url": action_url("publish", DOC_ID, sha)},
                    {"text": "❌ Reject", "url": action_url("reject", DOC_ID, sha)}])
    msg = f"✏️ <b>Edit updated</b> — document {DOC_ID}: changes applied: {applied}."
    if problems:
        msg += "\n⚠️ " + html.escape("; ".join(problems))
    telegram(msg, buttons)
    return 0


def main() -> int:
    if ACTION == "dismiss":
        return dismiss()
    if not branch_exists():
        telegram(f"ℹ️ The edit for document {DOC_ID} was already published or rejected — nothing done.")
        return 0
    return {"publish": publish, "reject": reject, "update": update}[ACTION]()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        telegram(f"⚠️ Action '{ACTION}' for document {DOC_ID} failed: {html.escape(str(exc)[:300])}")
        raise
