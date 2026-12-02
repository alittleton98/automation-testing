#!/usr/bin/env python3
"""Create issues if you like, edit your own, then triage the unassigned ones.

    python scripts/triage-issues.py [--repo owner/name]

Uses the account git is signed in to, and the repo of the folder it is launched from. Needs only
Python 3.9+ and git. Every edit goes to GitHub at once, and the script waits
for the answer. Nothing is saved locally.

Projects need a token with the "project" scope, which git's own sign-in often
lacks. To use one, set GH_TOKEN. It must belong to the account git is signed
in to. Tokens are never printed or stored.
"""

# How the script is laid out, top to bottom:
#
#   Terminal          - safe printing and input helpers. All input goes through
#                       ask(), which turns Ctrl+C / EOF into a "Back" exception
#                       so the user can never crash out of the script by accident.
#   Git and GitHub    - finding the repo, borrowing git's stored credential, and
#                       a small GraphQL client plus the Repo class that caches
#                       issues, labels, users, milestones, types and projects.
#   Showing           - read-only summaries printed to the terminal.
#   Editing one issue - one function per editable property, and the per-issue
#                       menu (edit_issue) that ties them together.
#   Creating an issue - the guided "new issue" flow.
#   The two steps     - step 1: edit issues assigned to you;
#                       step 2: walk through every open, unassigned issue.
#
# Design rules followed throughout:
#   * GitHub is the only source of truth. After every write, the issue is read
#     back, so what is shown is always what GitHub actually holds.
#   * Writes (mutations) are never retried automatically: a failed network call
#     may still have been applied, and retrying could duplicate it.
#   * All text that came from GitHub is passed through clean() before printing,
#     because issue titles and bodies are written by other people.

import argparse
import datetime
import json
import math
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.github.com/graphql"
LAUNCH_DIR = Path.cwd()  # the folder the script was launched from
# Typing this exact phrase at any prompt during triage ends step 2. It is long
# and unusual on purpose, so it cannot be entered by accident (e.g. as a title).
LEAVE_TRIAGE = "delay-triaging-unassigned-issues"
# Project field types this script knows how to edit. Others (assignees, labels,
# linked PRs, etc. shown as project fields) are edited through the issue itself.
EDITABLE_FIELDS = {"TEXT", "NUMBER", "DATE", "SINGLE_SELECT", "ITERATION"}


class ApiError(Exception):
    """A GitHub call failed.

    `kinds` holds the GraphQL error types GitHub returned (for example
    "INSUFFICIENT_SCOPES" or "FORBIDDEN"). It is empty when the failure was at
    the transport level (network error, HTTP status), which means GitHub may or
    may not have processed the request. Callers use that difference to decide
    whether a write could have landed.
    """

    def __init__(self, message, kinds=()):
        super().__init__(message)
        self.kinds = set(kinds)


class Back(Exception):
    """Leave the current prompt without changing anything."""


class LeaveTriage(Exception):
    """The whole leave phrase was entered.

    Raised from ask() at any depth and deliberately not caught by the generic
    handlers below (which catch Back and ApiError), so it unwinds straight up
    to triage_step().
    """


# --- Terminal ---------------------------------------------------------------


def clean(text, multiline=False):
    """Issue text is written by other people: drop terminal control codes.

    Characters in Unicode categories Cc (control: ESC, BEL, ...) and Cf (format:
    bidi overrides, zero-width joiners, ...) are replaced by spaces. This stops
    a malicious title from injecting ANSI escape sequences into the terminal or
    visually reordering text. Newlines and tabs survive only when `multiline`
    is set, so single-line fields cannot break the menu layout.
    """
    keep = "\n\t" if multiline else ""
    return "".join(
        c if c in keep or unicodedata.category(c) not in ("Cc", "Cf") else " "
        for c in str(text).replace("\r\n", "\n")
    )


def say(text=""):
    """Print sanitized text and flush, so output appears before the next prompt."""
    print(clean(text, multiline=True), flush=True)


# Consecutive EOFs seen by ask(). A closed terminal returns EOF forever, so a
# long run of them means nobody is there and the script should stop rather
# than spin in a loop.
_eof_count = 0
_leave_phrase = None  # set while triaging: entering it at any prompt stops triage


def ask(prompt):
    """One line of input. Ctrl+C or end-of-file means back, never exit.

    Returns the stripped answer. Raises Back on Ctrl+C / EOF, and LeaveTriage
    if the leave phrase is active and was typed.
    """
    global _eof_count
    try:
        try:
            answer = input(prompt)
        except EOFError:
            # On Windows Ctrl+C can arrive as EOF, just before the interrupt.
            # The short sleep lets that KeyboardInterrupt arrive here, inside
            # the outer try, instead of somewhere less predictable.
            time.sleep(0.2)
            _eof_count += 1
            if _eof_count >= 50:
                sys.exit("The terminal is closed. Stopping.")
            raise Back from None
    except KeyboardInterrupt:
        print()  # move off the half-typed line
        raise Back from None
    _eof_count = 0  # a real answer: the terminal is alive
    if _leave_phrase and answer.strip() == _leave_phrase:
        raise LeaveTriage
    return answer.strip()


def pause(prompt="Press Enter to go on. "):
    """Wait for Enter so a message is read before the screen moves on."""
    try:
        ask(prompt)
    except Back:
        pass


def pick(title, options, marks=None):
    """Numbered choice. Returns an index. Blank goes back.

    `options` are display strings. If `marks` is given (one bool per option),
    each line gets a [x] / [ ] checkbox, used for multi-value fields such as
    labels and assignees. The returned index is 0-based into `options`.

    Many callers put "(none)" first, so index 0 means "clear the value" and
    index i means their own list's item i - 1. Pickers with a single option
    act as a confirmation step: blank cancels, 1 confirms.
    """
    say(f"\n{title}")
    for i, option in enumerate(options, 1):
        mark = "" if marks is None else ("[x] " if marks[i - 1] else "[ ] ")
        say(f"  {i:>3}. {mark}{clean(option)}")
    while True:
        answer = ask("Number (blank to go back): ")
        if not answer:
            raise Back
        # isdecimal() rejects "-1", "1.0", " 2" etc. before int() is called.
        if answer.isdecimal() and 1 <= int(answer) <= len(options):
            return int(answer) - 1
        say(f"Enter a number from 1 to {len(options)}.")


# --- Git and GitHub ---------------------------------------------------------


def git(*args, stdin=None):
    """Run git in the launch folder. Returns stdout, or None if git failed.

    Interactive prompts are switched off (GIT_TERMINAL_PROMPT for git itself,
    GCM_INTERACTIVE for Git Credential Manager), so git never stops to ask for
    a password in the background; it fails instead, and the caller reports it.
    """
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    try:
        done = subprocess.run(
            ["git", *args],
            input=stdin,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            cwd=LAUNCH_DIR,
        )
    except FileNotFoundError:
        sys.exit("git is not installed or not on PATH.")
    return done.stdout if done.returncode == 0 else None


def find_repo(given):
    """Return (owner, name) from --repo, or else from the 'origin' remote.

    Accepted remote URL forms:
      https://github.com/owner/name(.git)
      https://user@github.com/owner/name(.git)   (credentials in the URL)
      git@github.com:owner/name(.git)            (SCP-style SSH)
      ssh://git@github.com/owner/name(.git)
    Only github.com is supported; GitHub Enterprise hosts will not match.
    """
    if given:
        match = re.fullmatch(r"([\w.-]+)/([\w.-]+)", given)
    else:
        url = (git("remote", "get-url", "origin") or "").strip()
        match = re.fullmatch(
            r"(?:https://(?:[^@/]+@)?github\.com/|git@github\.com:|ssh://git@github\.com/)"
            # Non-greedy name so an optional ".git" suffix is not swallowed.
            r"([\w.-]+)/([\w.-]+?)(?:\.git)?/?",
            url,
        )
    if not match:
        sys.exit(f"No GitHub repo found in {LAUNCH_DIR}. Launch this from inside one, or pass --repo owner/name.")
    return match.group(1), match.group(2)


def git_token():
    """Borrow the GitHub token git already has stored, via `git credential fill`.

    This asks whatever credential helper git is configured with (Git Credential
    Manager, macOS keychain, the store helper, ...) for the github.com password,
    which for GitHub is an OAuth or personal access token. The protocol is
    key=value lines ended by a blank line, and the answer comes back the same
    way. The token is only held in memory.
    """
    answer = git("credential", "fill", stdin="protocol=https\nhost=github.com\n\n")
    values = dict(line.split("=", 1) for line in (answer or "").splitlines() if "=" in line)
    if not values.get("password"):
        sys.exit("git is not signed in to GitHub. Sign in (a git fetch of a private repo asks), then run this again.")
    return values["password"]


def graphql(token, query, variables=None):
    """One blocking call. Reads are retried. Writes never are: one may have landed.

    Reads get up to 3 tries, retried only on 5xx answers and network errors,
    waiting 1s then 2s between tries. 4xx answers fail at once, since trying
    again would get the same answer. Returns the response's "data" object;
    raises ApiError on any failure, including GraphQL-level errors in an
    HTTP 200 response.
    """
    request = urllib.request.Request(
        API,
        data=json.dumps({"query": query, "variables": variables or {}}).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "issue-triage-script",  # GitHub rejects requests without one
        },
    )
    # Every write in this script is sent as a "mutation ..." document, so the
    # first word is enough to tell reads from writes.
    tries = 1 if query.lstrip().startswith("mutation") else 3
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            break
        except urllib.error.HTTPError as error:
            if error.code < 500 or attempt == tries:
                hint = {401: " (the sign-in was refused)", 403: " (refused, or rate limited)"}.get(error.code, "")
                raise ApiError(f"GitHub answered {error.code}{hint}") from None
        except (OSError, ValueError) as error:
            # OSError covers connection failures and timeouts (URLError is a
            # subclass); ValueError covers a response body that is not JSON.
            if attempt == tries:
                raise ApiError(f"Could not reach GitHub: {error}") from None
        time.sleep(attempt)  # simple linear backoff before the next try
    # GraphQL reports most problems (bad scopes, missing objects, validation)
    # as HTTP 200 with an "errors" list, so check for it explicitly.
    if payload.get("errors"):
        errors = payload["errors"]
        raise ApiError("; ".join(e.get("message", "?") for e in errors), [e.get("type") for e in errors])
    return payload["data"]


# GraphQL selection sets reused by several queries. They are plain strings
# spliced into queries with % formatting.

# A Projects (v2) board with its fields. The fragments pick up the extra data
# each field type needs for editing: options for single-select fields, and
# current plus completed iterations for iteration fields.
PROJECT = """
  id number title url closed
  fields(first: 100) { nodes {
    ... on ProjectV2FieldCommon { id name dataType }
    ... on ProjectV2SingleSelectField { options { id name } }
    ... on ProjectV2IterationField { configuration {
      iterations { id title startDate } completedIterations { id title startDate } } }
  } }
"""

# Everything shown or edited about one issue. Lists are capped at 100, the
# GraphQL page limit, which is far above any realistic count for one issue.
ISSUE = """
  id number title body url state stateReason createdAt updatedAt
  author { login } comments { totalCount }
  assignees(first: 100) { nodes { id login } }
  labels(first: 100) { nodes { id name } }
  milestone { id title }
  issueType { id name }
"""

# The issue's entries ("items") on project boards, with their field values.
# Each value type keeps its value in a differently named field, and each
# fragment also asks for the field's id (FIELD) so values can be matched to
# the project's field list. Archived items are included so the script knows
# the issue is already on that board and does not offer to add it again.
# hasNextPage is fetched so Repo.check() can refuse rather than silently show
# a partial list.
FIELD = "field { ... on ProjectV2FieldCommon { id } }"
PROJECT_ITEMS = """
  projectItems(first: 20, includeArchived: true) { pageInfo { hasNextPage } nodes {
    id isArchived project { id title }
    fieldValues(first: 100) { nodes {
      ... on ProjectV2ItemFieldTextValue { value: text %(f)s }
      ... on ProjectV2ItemFieldNumberValue { number %(f)s }
      ... on ProjectV2ItemFieldDateValue { date %(f)s }
      ... on ProjectV2ItemFieldSingleSelectValue { name %(f)s }
      ... on ProjectV2ItemFieldIterationValue { title %(f)s }
    } }
  } }
""" % {"f": FIELD}


def field_values(item):
    """{field id: value to show}

    Takes one project item and flattens its typed field values into a single
    dict. Each value node carries its data under one of the keys requested in
    PROJECT_ITEMS; the first present one is used. Value types not requested
    there come back as empty nodes and are skipped.
    """
    values = {}
    for node in item["fieldValues"]["nodes"]:
        if node and node.get("field"):
            shown = [node[k] for k in ("value", "number", "date", "name", "title") if node.get(k) is not None]
            if shown:
                values[node["field"]["id"]] = shown[0]
    return values


class Repo:
    """One repository on GitHub, as seen by one signed-in account.

    Holds a cache of everything the menus need, filled by load():
      projects     {project id: project}  boards linked to the repo, plus any
                                          other board one of its issues is on
      projects_ok  False if the token may not read projects (missing scope)
      issues       {issue id: issue}      all issues, open and closed
      labels, users, milestones, types    choices offered in the menus
    Single issues are re-read with refresh() after every change, so the cache
    never drifts far from GitHub.
    """

    def __init__(self, token, owner, name):
        self.token, self.owner, self.name = token, owner, name
        # Asking who the token belongs to also checks that it works at all.
        self.me = self.call("query { viewer { login } }")["viewer"]["login"]
        self.projects, self.projects_ok, self.issues = {}, True, {}

    def call(self, query, **variables):
        return graphql(self.token, query, variables)

    def pages(self, connection, args, body):
        """Every node of one of the repo's connections.

        `connection` is the field name on Repository (e.g. "labels"), `args`
        are extra arguments, written with a leading ", " because they follow
        `after`, and `body` is the selection for each node. Follows the cursor
        50 nodes at a time until hasNextPage is false. The connection is
        aliased to `found` so the result is read the same way every time.
        """
        query = """query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) {
            found: %s(first: 50, after: $after%s) { pageInfo { hasNextPage endCursor } nodes { %s } } } }"""
        nodes, after = [], None
        while True:
            data = self.call(query % (connection, args, body), owner=self.owner, name=self.name, after=after)
            found = data["repository"]["found"]
            if found is None:  # issue types: the owner has none
                return nodes
            # Nodes can be null (e.g. something deleted mid-read): skip them.
            nodes += [n for n in found["nodes"] if n]
            if not found["pageInfo"]["hasNextPage"]:
                return nodes
            after = found["pageInfo"]["endCursor"]

    def load(self):
        """(Re)read everything from GitHub. Used at start-up and on refresh."""
        # Projects first: whether they can be read decides which issue query
        # is used (see issue_body). A token without the "project" scope gets
        # an error here; the script then carries on without projects.
        try:
            self.projects = {p["id"]: p for p in self.pages("projectsV2", "", PROJECT)}
        except ApiError as error:
            if not error.kinds & {"INSUFFICIENT_SCOPES", "FORBIDDEN"}:
                raise
            self.projects, self.projects_ok = {}, False
        query = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { id } }"
        self.id = self.call(query, owner=self.owner, name=self.name)["repository"]["id"]  # needed to create issues
        self.labels = self.pages("labels", "", "id name")
        self.users = self.pages("assignableUsers", "", "id login")
        self.milestones = self.pages("milestones", ", states: OPEN", "id title")  # closed ones are not offered
        self.types = self.pages("issueTypes", "", "id name")  # empty unless the org defines issue types
        self.load_issues()

    def issue_body(self):
        """The selection for one issue, with project data only if readable.

        Asking for projectItems without the "project" scope would make the
        whole query fail, so it is left out in that case.
        """
        return ISSUE + (PROJECT_ITEMS if self.projects_ok else "")

    def load_issues(self):
        """Re-read every issue (newest first), without re-reading the rest."""
        issues = self.pages("issues", ", orderBy: {field: CREATED_AT, direction: DESC}", self.issue_body())
        self.issues = {i["id"]: self.check(i) for i in issues}
        # An issue can be in a project that is not linked to this repo.
        # Fetch each such project once, so its fields can be shown and edited.
        # A null node means the project exists but cannot be read; it is then
        # skipped (properties() ignores items whose project is unknown).
        for issue in issues:
            for item in self.items(issue):
                key = item["project"]["id"]
                if key not in self.projects:
                    data = self.call("query($id: ID!) { node(id: $id) { ... on ProjectV2 { %s } } }" % PROJECT, id=key)
                    if data["node"]:
                        self.projects[key] = data["node"]

    @staticmethod
    def check(issue):
        """Refuse an issue whose project list was cut off, rather than show it partly."""
        if issue.get("projectItems", {}).get("pageInfo", {}).get("hasNextPage"):
            raise ApiError(f"Issue #{issue['number']} is in more than 20 projects, which this script cannot read.")
        return issue

    @staticmethod
    def items(issue):
        """The issue's project items. Safe when projects were not read at all."""
        nodes = (issue.get("projectItems") or {}).get("nodes") or []
        return [n for n in nodes if n and n.get("project")]

    def refresh(self, issue_id):
        """Re-read one issue from GitHub, update the cache, and return it."""
        data = self.call("query($id: ID!) { node(id: $id) { ... on Issue { %s } } }" % self.issue_body(), id=issue_id)
        if not data["node"]:
            self.issues.pop(issue_id, None)
            raise ApiError("This issue is no longer there (deleted or moved).")
        self.issues[issue_id] = self.check(data["node"])
        return self.issues[issue_id]

    def change(self, mutation, **fields):
        """Run one GitHub mutation whose input type follows the usual naming.

        GitHub names the input type after the mutation, e.g. "closeIssue" takes
        a "CloseIssueInput!", so the type is built from the name. Nothing is
        read back here; callers call refresh() to see the result.
        """
        input_type = mutation[0].upper() + mutation[1:] + "Input!"
        self.call(
            "mutation($input: %s) { %s(input: $input) { clientMutationId } }" % (input_type, mutation), input=fields
        )

    def create(self, **fields):
        """Returns the new issue's id, number and url."""
        data = self.call(
            "mutation($input: CreateIssueInput!) { createIssue(input: $input) { issue { id number url } } }",
            input={"repositoryId": self.id, **fields},
        )
        return data["createIssue"]["issue"]

    def users_me_first(self):
        """Assignable users, the signed-in user first, then alphabetical."""
        return sorted(self.users, key=lambda u: (u["login"] != self.me, u["login"].lower()))

    def mine(self, issue):
        """True if the signed-in user is one of the issue's assignees."""
        return any(a["login"] == self.me for a in issue["assignees"]["nodes"])

    def select(self, test):
        """Cached issues for which test(issue) is true, newest first."""
        return [i for i in self.issues.values() if test(i)]


# --- Showing ----------------------------------------------------------------


def names(connection, key):
    """Comma-separated `key` of each node in a GraphQL connection, or "none"."""
    return ", ".join(n[key] for n in connection["nodes"]) or "none"


def shown(node, key):
    """node[key], or "none" for an empty single-valued field (e.g. no milestone)."""
    return node[key] if node else "none"


def report(repo):
    """Print the opening overview: issue counts, projects, and your share."""
    everything = list(repo.issues.values())
    is_open = [i for i in everything if i["state"] == "OPEN"]
    say(f"\n{repo.owner}/{repo.name}, signed in as {repo.me}")
    say(f"  All issues: {len(is_open)} open, {len(everything) - len(is_open)} closed")
    if not repo.projects_ok:
        say("  Projects: NOT READ. The sign-in may not read projects (it needs the \"project\" scope).")
        say("            To include them, set GH_TOKEN to a token of yours that has it and run this again.")
    else:
        say(f"  Projects: {len(repo.projects)}")
        for project in repo.projects.values():
            # How many of this repo's issues have an item on this board.
            count = sum(item["project"]["id"] == project["id"] for i in everything for item in repo.items(i))
            state = ", closed" if project["closed"] else ""
            say(f"    {clean(project['title'])} (#{project['number']}{state}): {count} of this repo's issues")
    for title, test in (
        ("Assigned to you", repo.mine),
        ("Unassigned", lambda i: not i["assignees"]["nodes"]),
    ):
        found = [i for i in everything if test(i)]
        opened = sum(i["state"] == "OPEN" for i in found)
        say(f"  {title}: {opened} open, {len(found) - opened} closed")


def show_issue(repo, issue):
    """Print an issue's header and body. Long bodies are cut at 1500 characters."""
    say(f"\n#{issue['number']} {clean(issue['title'])}\n{issue['url']}")
    say(f"Opened by {shown(issue['author'], 'login')} on {issue['createdAt'][:10]}, "
        f"updated {issue['updatedAt'][:10]}, {issue['comments']['totalCount']} comments")
    body = clean(issue["body"], multiline=True).strip()
    say("\n" + (body if len(body) <= 1500 else body[:1500] + "\n[cut here: choose Body to see it all]"))


# --- Editing one issue ------------------------------------------------------
#
# Every edit function below has the signature edit(repo, issue). It either
# sends one change to GitHub and returns, or raises Back to cancel. The menu
# in edit_issue() calls it, reports "Saved.", and then re-reads the issue.


def edit_title(repo, issue):
    title = ask("New title (blank to go back): ")
    if not title:
        raise Back
    repo.change("updateIssue", id=issue["id"], title=title)


def edit_body(repo, issue):
    """Edit the body in the user's own editor, through a temporary file.

    Flow:
      1. Write the current body to a temp .md file.
      2. Open $VISUAL / $EDITOR (Notepad on Windows, vi elsewhere).
      3. Wait for the user to confirm they saved and closed it.
      4. Before sending, re-read the issue. If someone else changed the body
         meanwhile, refuse rather than silently overwrite their edit.
    The temp file is deleted when the edit is sent or dropped unchanged. If
    anything goes wrong after the editor opened, it is kept and its path
    printed, so the user's text is never lost.
    """
    # Line endings are normalised so a CRLF body is not "changed" just by an
    # editor that saves LF (or the other way round).
    original = (issue["body"] or "").replace("\r\n", "\n")
    handle, path = tempfile.mkstemp(prefix=f"issue-{issue['number']}-", suffix=".md")
    path = Path(path)
    with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as file:
        file.write(original)
    keep = False
    try:
        editor = os.environ.get("VISUAL") or os.environ.get("EDITOR") or ("notepad" if os.name == "nt" else "vi")
        # EDITOR may be a bare path containing spaces (common on Windows, e.g.
        # C:\Program Files\...\code.exe), which must not be split. Otherwise
        # it may carry arguments ("code --wait"), so it is split shell-style.
        # Windows uses non-POSIX splitting to keep backslashes, which leaves
        # quotes in place, so they are stripped by hand.
        command = [editor] if Path(editor).is_file() else [
            part.strip('"') for part in shlex.split(editor, posix=os.name != "nt")
        ]
        try:
            subprocess.run([*command, str(path)], check=False)
        except OSError as error:
            raise ApiError(f"Could not open the editor: {error}") from None
        keep = True  # from here the file may hold work
        # Some editors return before the window closes, so the user says when.
        try:
            ask("Save and close the editor, then press Enter (Ctrl+C to drop the edit): ")
        except Back:
            # Dropping the edit: keep the file only if it holds changes.
            keep = path.read_text(encoding="utf-8-sig") != original
            raise
        # utf-8-sig drops the byte-order mark Notepad may add at the start.
        body = path.read_text(encoding="utf-8-sig")
        if body == original:
            keep = False
            say("Nothing changed.")
            raise Back
        # Check that nobody else changed the body while the editor was open.
        if (repo.refresh(issue["id"])["body"] or "").replace("\r\n", "\n") != original:
            raise ApiError("Someone changed the body while you were editing. Yours was not sent.")
        repo.change("updateIssue", id=issue["id"], body=body)
        keep = False  # sent: the file is no longer needed
    finally:
        if keep:
            say(f"Your text is kept at {path}")
        else:
            path.unlink(missing_ok=True)


def edit_state(repo, issue):
    """Close an open issue (asking for the reason), or reopen a closed one."""
    if issue["state"] == "OPEN":
        reason = ["COMPLETED", "NOT_PLANNED"][pick("Close as", ["Completed", "Not planned"])]
        repo.change("closeIssue", issueId=issue["id"], stateReason=reason)
    else:
        pick("This issue is closed", ["Reopen it"])  # one option: a confirmation
        repo.change("reopenIssue", issueId=issue["id"])


def toggle(repo, issue, what, choices, key, add, remove, target, ids):
    """Add or remove one at a time, so nobody else's change is overwritten.

    Shared by assignees and labels. GitHub has separate add and remove
    mutations for these, which change only the given ids, unlike a
    "set the whole list" call that would undo concurrent edits by others.

      what     the issue field holding the current values ("assignees")
      choices  everything that can be added, each a dict with "id" and `key`
      key      the field to display ("login" or "name")
      add, remove  mutation names; target, ids  their argument names

    Loops so several can be toggled in a row; Back from pick() ends it.
    """
    while True:
        current = {n["id"] for n in issue[what]["nodes"]}
        # A current one may no longer be offered (a person who left): still removable.
        options = choices + [n for n in issue[what]["nodes"] if n["id"] not in {c["id"] for c in choices}]
        if not options:
            say(f"This repo has no {what} to choose from.")
            raise Back
        chosen = options[pick(f"Add or remove {what}", [o[key] for o in options], [o["id"] in current for o in options])]
        adding = chosen["id"] not in current
        repo.change(add if adding else remove, **{target: issue["id"], ids: [chosen["id"]]})
        issue = repo.refresh(issue["id"])
        # GitHub can accept an assignment and quietly not make it.
        if (chosen["id"] in {n["id"] for n in issue[what]["nodes"]}) != adding:
            raise ApiError("GitHub accepted the call but did not make the change. Check your access.")
        say(f"Saved. Now: {names(issue[what], key)}")


def edit_assignees(repo, issue):
    toggle(repo, issue, "assignees", repo.users_me_first(), "login",
           "addAssigneesToAssignable", "removeAssigneesFromAssignable", "assignableId", "assigneeIds")


def edit_labels(repo, issue):
    toggle(repo, issue, "labels", repo.labels, "name",
           "addLabelsToLabelable", "removeLabelsFromLabelable", "labelableId", "labelIds")


def edit_milestone(repo, issue):
    # Choice 0 is "(none)"; sending a null id clears the milestone.
    i = pick("Milestone", ["(none)"] + [m["title"] for m in repo.milestones])
    repo.change("updateIssue", id=issue["id"], milestoneId=repo.milestones[i - 1]["id"] if i else None)


def edit_type(repo, issue):
    # Choice 0 is "(none)"; sending a null id clears the type.
    i = pick("Type", ["(none)"] + [t["name"] for t in repo.types])
    repo.change("updateIssueIssueType", issueId=issue["id"], issueTypeId=repo.types[i - 1]["id"] if i else None)


def add_to_project(repo, issue):
    """Put the issue on a project board it is not already on.

    Closed boards are not offered. Boards it is already on (archived items
    included) are left out too.
    """
    inside = {item["project"]["id"] for item in repo.items(issue)}
    options = [p for p in repo.projects.values() if not p["closed"] and p["id"] not in inside]
    if not options:
        say("There is no other open project to add it to.")
        raise Back
    project = options[pick("Add to project", [p["title"] for p in options])]
    repo.change("addProjectV2ItemById", projectId=project["id"], contentId=issue["id"])


def edit_project_field(project, item, field):
    """Returns an edit for one project field.

    The menu wants one edit(repo, issue) function per row, so this builds one
    per (project, item, field) and keeps those three in the closure.
    """

    def edit(repo, issue):
        kind = field["dataType"]
        target = {"projectId": project["id"], "itemId": item["id"], "fieldId": field["id"]}
        # value ends up as the ProjectV2FieldValue input GitHub expects, for
        # example {"date": "2026-01-31"}, or None to clear the field.
        if kind in ("SINGLE_SELECT", "ITERATION"):
            # Fixed choices: pick from a list, with "(none)" first.
            if kind == "SINGLE_SELECT":
                options, key = field["options"], "singleSelectOptionId"
                labels = [o["name"] for o in options]
            else:
                # Completed iterations are offered too, so past work can be
                # filed under the sprint it belonged to.
                setup = field["configuration"]
                options, key = setup["iterations"] + setup["completedIterations"], "iterationId"
                labels = [f"{o['title']} (from {o['startDate']})" for o in options]
            i = pick(field["name"], ["(none)"] + labels)
            value = {key: options[i - 1]["id"]} if i else None
        else:
            # Free entry: typed and checked here before anything is sent.
            hint = {"NUMBER": "a number", "DATE": "YYYY-MM-DD", "TEXT": "text"}[kind]
            answer = ask(f"{clean(field['name'])} ({hint}, - to clear, blank to go back): ")
            if not answer:
                raise Back
            try:
                if answer == "-":
                    value = None
                elif kind == "NUMBER":
                    value = {"number": float(answer)}
                    # float() accepts "nan" and "inf", which JSON cannot carry.
                    if not math.isfinite(value["number"]):
                        raise ValueError
                elif kind == "DATE":
                    datetime.datetime.strptime(answer, "%Y-%m-%d")  # validates only
                    value = {"date": answer}
                else:
                    value = {"text": answer}
            except ValueError:
                say(f"That is not {hint}. Nothing changed.")
                raise Back from None
        # Setting a field to null is not allowed; clearing is its own mutation.
        if value is None:
            repo.change("clearProjectV2ItemFieldValue", **target)
        else:
            repo.change("updateProjectV2ItemFieldValue", value=value, **target)

    return edit


def remove_from_project(project, item):
    """Returns an edit that takes the issue off one project board, after confirmation."""

    def edit(repo, issue):
        pick(f"Remove from {project['title']}? Its field values there are lost", ["Remove it"])
        repo.change("deleteProjectV2Item", projectId=project["id"], itemId=item["id"])

    return edit


def properties(repo, issue):
    """[(label, current value, edit)]

    The rows of an issue's menu, in display order. The issue's own fields come
    first, then, for each open board the issue is on, that board's editable
    fields and a "remove" row, then "Add to a project". Rows that cannot apply
    are left out: Type when the owner has no issue types, project rows when
    projects could not be read, and boards that are closed, unknown, or where
    the item is archived.
    """
    rows = [
        ("Title", issue["title"], edit_title),
        ("Body", f"{len(issue['body'] or '')} characters", edit_body),
        ("State", issue["state"].lower(), edit_state),
        ("Assignees", names(issue["assignees"], "login"), edit_assignees),
        ("Labels", names(issue["labels"], "name"), edit_labels),
        ("Milestone", shown(issue["milestone"], "title"), edit_milestone),
    ]
    if repo.types:
        rows.append(("Type", shown(issue["issueType"], "name"), edit_type))
    if repo.projects_ok:
        for item in repo.items(issue):
            project = repo.projects.get(item["project"]["id"])
            if not project or project["closed"] or item["isArchived"]:
                continue
            values = field_values(item)
            for field in project["fields"]["nodes"]:
                if field and field.get("dataType") in EDITABLE_FIELDS:
                    value = values.get(field["id"], "none")
                    rows.append((f"{project['title']}: {field['name']}", value, edit_project_field(project, item, field)))
            rows.append((f"{project['title']}: remove", "", remove_from_project(project, item)))
        rows.append(("Add to a project", "", add_to_project))
    return rows


def edit_issue(repo, issue_id, keep_open, blank="to go back to the list", allow_new=False):
    """Menu for one issue, until the user goes back or keep_open says it left the list.

      keep_open  test(issue) -> bool: the filter of the list the issue came
                 from. Once an edit makes it false (for example the issue was
                 assigned during triage), the menu closes on its own.
      blank      wording for what a blank answer does, shown in the prompt.
      allow_new  also offer "n" to create a new issue without leaving this one
                 (used in triage, where leaving would move to the next issue).

    Errors from a single edit are reported and the menu stays open. Back
    raised by the prompt itself (Ctrl+C here) is not caught, so it reaches the
    caller.
    """
    # Read fresh: the list the user picked from may be minutes old.
    issue = repo.refresh(issue_id)
    if not keep_open(issue):
        say(f"#{issue['number']} changed on GitHub and is no longer in this list.")
        return
    show_issue(repo, issue)
    while True:
        rows = properties(repo, issue)
        say(f"\nProperties of #{issue['number']} {clean(issue['title'])}")
        for i, (label, value, _) in enumerate(rows, 1):
            say(f"  {i:>3}. {clean(label)}{': ' if value != '' else ''}{clean(value)}")
        new = ", n for a new issue" if allow_new else ""
        answer = ask(f"Number to edit{new} (blank {blank}): ")
        if not answer:
            return
        creating = allow_new and answer == "n"
        if not creating and not (answer.isdecimal() and 1 <= int(answer) <= len(rows)):
            say(f"Enter a number from 1 to {len(rows)}.")
            continue
        try:
            if creating:
                create_issue(repo)
                say(f"\nBack to #{issue['number']}.")
            else:
                rows[int(answer) - 1][2](repo, issue)
                say("Saved.")
        except Back:
            pass
        except (ApiError, OSError, UnicodeError) as error:
            # OSError / UnicodeError come from edit_body's temp file handling.
            say(f"Not done: {error}")
        except KeyboardInterrupt:
            # Ctrl+C while a request was in flight: it may have been applied.
            say("\nInterrupted. The last change may or may not have been made. Reading the issue again.")
        # Always read back: what is shown next is what GitHub holds.
        issue = repo.refresh(issue_id)
        if not keep_open(issue):
            say(f"#{issue['number']} is no longer in this list.")
            return


# --- Creating an issue ------------------------------------------------------


def create_issue(repo):
    """Asks for the basics, confirms, creates, then opens the new issue's menu.

    Only title, a one-line description, type and one assignee are asked for up
    front; everything else (labels, projects, a longer body in an editor) is
    done from the menu that opens afterwards. Raises Back if cancelled.
    """
    title = ask("\nTitle (blank to cancel): ")
    if not title:
        raise Back
    body = ask("Description, one line (blank for none, you can write more after): ")
    fields, kind = {"title": title, "body": body}, "none"
    if repo.types:
        i = pick("Type", ["(none)"] + [t["name"] for t in repo.types])
        if i:
            fields["issueTypeId"], kind = repo.types[i - 1]["id"], repo.types[i - 1]["name"]
    users = repo.users_me_first()
    # `i` is reused here; from now on it is the assignee choice (0 = nobody).
    i = pick("Assign to", ["(nobody)"] + [u["login"] for u in users])
    if i:
        fields["assigneeIds"] = [users[i - 1]["id"]]
    say(f"\nTitle: {clean(title)}\nDescription: {clean(body) or 'none'}\nType: {clean(kind)}\n"
        f"Assigned to: {users[i - 1]['login'] if i else 'nobody'}")
    if ask(f"Create it in {repo.owner}/{repo.name}? (y, anything else cancels): ").lower() != "y":
        raise Back
    # Creating is a write that is never retried. If the call fails without a
    # clear refusal from GitHub, the issue may exist anyway, so the user is
    # told to check rather than invited to send a duplicate.
    try:
        issue = repo.create(**fields)
    except ApiError as error:
        if error.kinds:  # GitHub answered, and refused
            raise
        raise ApiError(f"{error}. It may have been created: look before trying again.") from None
    except KeyboardInterrupt:
        raise ApiError("Interrupted. It may have been created: look before trying again.") from None
    say(f"Created #{issue['number']}: {issue['url']}")
    try:
        new = repo.refresh(issue["id"])
    except ApiError as error:
        say(f"It was created, but could not be read back: {error}")
        return
    # GitHub silently drops an assignee or type it will not accept (for
    # example without write access), so check what was actually stored.
    if i and users[i - 1]["id"] not in {a["id"] for a in new["assignees"]["nodes"]}:
        say("GitHub did not assign it. Check your access.")
    if "issueTypeId" in fields and not new["issueType"]:
        say("GitHub did not set the type. Check your access.")
    # Always keep the menu open for the new issue, whatever list it would be in.
    edit_issue(repo, issue["id"], lambda _: True, "when finished")


def offer_create(repo):
    """Optional, and reachable even when both lists are empty.

    Asked once at start-up, and repeated after each issue created, so several
    can be filed in a row before moving on to the steps.
    """
    while True:
        try:
            answer = ask("\nCreate a new issue? (y, or blank to go on): ").lower()
        except Back:
            answer = ""
        if answer in ("", "n", "no"):
            return
        if answer not in ("y", "yes"):
            say("Enter y, or leave it blank.")
            continue
        try:
            create_issue(repo)
        except Back:
            say("Cancelled.")
        except ApiError as error:
            say(f"Not done: {error}")
        except KeyboardInterrupt:
            say("\nInterrupted.")


# --- The two steps ----------------------------------------------------------


def list_step(repo, title, test, instructions, handle_word, stop_when_empty=False):
    """A numbered list of issues with a command prompt below it.

      test         a function returning the filter to use. It is called
                   again each round so the filter can change (e.g. "show
                   closed" toggled) between rounds.
      handle_word  called with any other answer; returns True to leave.
    Built-in answers: a number opens that issue, n creates one, r re-reads
    everything. The list is rebuilt from the cache each round, so edits made
    in an issue's menu show up immediately.
    """
    while True:
        try:
            issues = repo.select(test())
            if stop_when_empty and not issues:
                return
            say(f"\n{title}: {len(issues)}")
            for i, issue in enumerate(issues, 1):
                closed = "" if issue["state"] == "OPEN" else " [closed]"
                say(f"  {i:>3}. #{issue['number']} {clean(issue['title'])}{closed}")
            say(instructions)
            answer = ask("> ")
            if answer.isdecimal() and 1 <= int(answer) <= len(issues):
                edit_issue(repo, issues[int(answer) - 1]["id"], test())
            elif answer == "n":
                create_issue(repo)
            elif answer == "r":
                repo.load()
            elif handle_word(answer):
                return
            elif answer:
                say("That is not one of the choices.")
        except Back:
            pass  # Ctrl+C or a cancelled sub-menu: just show the list again
        except ApiError as error:
            say(f"Not done: {error}")
        except KeyboardInterrupt:
            say("\nInterrupted. Enter r to read everything again.")


def edit_step(repo):
    """Step 1: edit the issues assigned to you. Skipped if there are none."""
    show_closed = False

    def test():
        # Copy the flag into a local, so the filter returned keeps the value
        # it had when it was made. An issue menu opened with "open only" then
        # stays that way even if the flag changes later.
        with_closed = show_closed
        return lambda i: repo.mine(i) and (with_closed or i["state"] == "OPEN")

    def word(answer):
        """Handles the step's own commands: c toggles closed, done leaves."""
        nonlocal show_closed
        if answer == "c":
            show_closed = not show_closed
        return answer == "done"

    list_step(
        repo, "Step 1 of 2. Issues assigned to you", test,
        "Number to edit an issue, n for a new one, c to show or hide closed ones, r to refresh, done to go on to triage.",
        lambda answer: word(answer),
        stop_when_empty=True,
    )
    if not repo.select(test()):
        say("\nNo open issues assigned to you. Going on to triage.")


def unassigned(issue):
    """The triage filter: open and assigned to nobody."""
    return issue["state"] == "OPEN" and not issue["assignees"]["nodes"]


def triage_round(repo):
    """Opens every unassigned issue once, in turn.

    `seen` records the issues already shown in this round, so an issue left
    unassigned (the user just looked and moved on) is not shown again straight
    away. Issues that become unassigned during the round, or are created in
    it, are picked up too, because the list is rebuilt from the cache each
    time.
    """
    seen = set()
    while True:
        waiting = [i for i in repo.select(unassigned) if i["id"] not in seen]
        if not waiting:
            return
        issue_id = waiting[0]["id"]
        say(f"\n--- Triage: {len(waiting)} to go in this round ---")
        say(f"To stop, enter: {LEAVE_TRIAGE}")
        try:
            edit_issue(repo, issue_id, unassigned, "for the next issue", allow_new=True)
            seen.add(issue_id)
        except Back:
            # Ctrl+C at the menu prompt. The issue is not marked seen, so it
            # comes up again: leaving triage needs the leave phrase.
            say("Still triaging.")
        except ApiError as error:
            # Marked seen so one broken issue cannot block the whole round.
            say(f"Not done: {error}")
            seen.add(issue_id)
            pause()
        except KeyboardInterrupt:
            say("\nInterrupted. Still triaging.")


def triage_step(repo):
    """Goes round the unassigned issues until none are left or the phrase is entered.

    Triage is meant to be finished, not abandoned halfway, so blank answers
    and Ctrl+C never leave it. Only the leave phrase does, which ask() turns
    into LeaveTriage wherever the user happens to be.
    """
    global _leave_phrase
    say(f"\nStep 2 of 2. Open unassigned issues to triage: {len(repo.select(unassigned))}")
    _leave_phrase = LEAVE_TRIAGE
    try:
        while repo.select(unassigned):
            triage_round(repo)
            if repo.select(unassigned):
                # Some were looked at but left unassigned. Re-read the issues
                # (others may have assigned or opened some) and go round again.
                say("\nThat was the last one. Going round again for those still unassigned.")
                try:
                    repo.load_issues()
                except ApiError as error:
                    say(f"Could not refresh: {error}")
                    pause()
                except KeyboardInterrupt:
                    say("\nInterrupted. Still triaging.")
    except LeaveTriage:
        pass
    finally:
        _leave_phrase = None  # the phrase means nothing outside triage
    left = len(repo.select(unassigned))
    say(f"\n{left} unassigned issues left for later." if left else "\nNo unassigned issues left.")


def connect(owner, name):
    """Sign in and load the repo.

    git's stored credential is always used to learn who the user is. If
    GH_TOKEN is set (usually to get the "project" scope), it is used instead,
    but only if it belongs to the same account, so the script never acts as
    someone other than the person git says is signed in.
    """
    signed_in = git_token()
    repo = Repo(signed_in, owner, name)
    other = os.environ.get("GH_TOKEN")
    if other:
        as_other = Repo(other, owner, name)
        if as_other.me != repo.me:
            sys.exit(f"GH_TOKEN belongs to {as_other.me}, but git is signed in as {repo.me}.")
        repo = as_other
    say(f"Reading issues and projects of {owner}/{name}...")
    repo.load()
    return repo


def main():
    """Overview, optional new issues, step 1 (your issues), step 2 (triage)."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", metavar="owner/name", help="default: the origin of the repo in the folder this is launched from")
    owner, name = find_repo(parser.parse_args().repo)
    # Consoles with a narrow encoding (e.g. cp1252 on Windows) would crash on
    # an emoji in an issue title; print a replacement character instead.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")
    # Piped input would be read as answers to prompts, so refuse it.
    if not sys.stdin.isatty():
        sys.exit("This script asks questions, so run it in a terminal.")
    try:
        repo = connect(owner, name)
    except ApiError as error:
        sys.exit(f"Stopped: {clean(error)}")
    except KeyboardInterrupt:
        sys.exit("\nStopped. Nothing was changed.")
    report(repo)
    offer_create(repo)
    edit_step(repo)
    # Other people may have assigned or opened some since the start.
    # Triage needs a current list, so keep trying until the read succeeds.
    while True:
        try:
            repo.load()
            break
        except ApiError as error:
            say(f"Could not refresh: {error}")
            try:
                ask("Press Enter to try again. ")
            except Back:
                pass
        except KeyboardInterrupt:
            say("\nStill reading issues for triage.")
    triage_step(repo)


if __name__ == "__main__":
    main()
