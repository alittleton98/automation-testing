# Keeper skeleton

A runnable skeleton of keeper-app: the same packages, page addresses, api routes, databases and scheduled jobs, with every sign-in and every outside service simulated. Nothing here reaches another company's service. The only network use is Docker, pnpm and the build fetching packages.

**Do not put real people's information in it.** Sign-in is one shared password over plain http, and any email can be used. The clocks, letters, agreements and loan terms are placeholders, not law.

## Run it on a Linux server

With Docker (Engine and the Compose plugin):

```
sudo bash scripts/install-prereqs.sh      # once, if Docker is not there yet
cp .env.example .env      # set APP_PASSWORD, and POSTGRES_PASSWORD (letters and digits) before the first start
bash scripts/up.sh
bash scripts/smoke-test.sh http://localhost:3000 <APP_PASSWORD>
```

Open `http://<server>:3000`. Only the web port is published. Docker's published ports go around `ufw`, so to keep the page off the internet set `BIND_ADDR=127.0.0.1` in `.env` and use an SSH tunnel: `ssh -L 3000:localhost:3000 <server>`. `bash scripts/down.sh` stops it and keeps the data.

Run `up.sh` with `sudo` unless your user is in the `docker` group (`install-prereqs.sh --docker-group` adds it, which is the same as giving it root).

Without Docker (Node 20 or later, pnpm 9.12, Postgres):

```
sudo bash scripts/install-prereqs.sh --native   # once; also makes the databases and /etc/keeper.env
bash scripts/build.sh
bash scripts/start.sh     # in memory, unless DATABASE_URL and AUTH_DATABASE_URL are set
```

To keep it running, use the three units in `infra/systemd`. They expect the built repo at `/opt/automation-testing`, a `keeper` user that can read it, Postgres with two databases, and `/etc/keeper.env`:

```
APP_PASSWORD=keeper
INTERNAL_TICK_KEY=internal
TZ=America/Chicago
DATABASE_URL=postgres://keeper:<password>@localhost:5432/keeper
AUTH_DATABASE_URL=postgres://keeper:<password>@localhost:5432/identity
```

## Signing in

The password is `APP_PASSWORD` (`keeper` unless you change it). It is also the answer to everything else Keeper would check: the firm's and the lender's second step, a phone code, a signature, and a bank's or Google's own sign-in page. Any email works, and a new one makes a new member. These come ready:

| Email              | Opens                                    |
| ------------------ | ---------------------------------------- |
| `member@sim.test`  | A member with one case                   |
| `steward@sim.test` | The steward desk at Sim Local 1          |
| `manager@sim.test` | The union pages, as the business manager |
| `lawyer@sim.test`  | The firm desk                            |
| `lender@sim.test`  | The lending desk                         |
| `admin@sim.test`   | Admin                                    |

## The simulator

`/sim` shows every call that would have left, and plays the outside world: deliver or return a letter, receive a text, finish a notary session, run a scheduled job, or make a service fail or slow down.

Simulated: mail, fax, notary, texts, phone check, email, bank, payroll, medical records, Google, Microsoft, addresses, provider registry, weather, coverage lookup, the law source watch, the assistant and voice. Firebase sign-in is the password.

## What is where

| Folder               | What it is                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `apps/web`           | Next.js 16, React 19. All of keeper-app's page addresses; pages not built here say so.           |
| `apps/api`           | Hono on Node. `keeper-routes.json` lists keeper-app's 472 routes; the ones not built answer 501. |
| `packages/core`      | Cases, the walk, placeholder clocks and letters, PDFs, storage (Postgres or memory).             |
| `packages/specialty` | The simulated outside services.                                                                  |
| `infra`              | Docker and systemd.                                                                              |
| `scripts`            | Start, stop, build, develop, smoke test.                                                         |

## How it differs from keeper-app

- No law: no statutes, rates, state rules, decision tree or real letter wording. A walk is a short list of steps.
- Tables keep keeper-app's names, but each row is one JSON document.
- The web has one `/api` route that forwards to the api, where keeper-app has one per call. The session is a cookie.
- PDFs are plain text, with no Chromium. English only. No mobile app, Outlook add-in or Keeper styling beyond its colours.
- The scheduler process stands in for Google Cloud Scheduler.

## Test

```
pnpm install
pnpm format:check && pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

The tests run on memory. To run them on Postgres too, set `TEST_DATABASE_URL` and `TEST_IDENTITY_URL` to two throwaway databases.

# Change log

Every major change adds a section at the end: what was done, why, how it was checked, and what is still open. Earlier sections are not rewritten. A later section corrects them.

## 2026-11-30: Built the keeper-app skeleton

### What was asked

A skeleton of keeper-app in this repo, with sign-in replaced by a password typed by hand and every outside source simulated. It has to run on a dedicated Linux server and be tested in WSL as it was built. Security was not a concern. The repo had been emptied by `eab6fb6` ("scrap and reset"), so this started from nothing. keeper-app was only read.

### What was done and why

| What                                                                                  | Why                                                                                                                                                       |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kept keeper-app's four workspace packages, package names and main frameworks          | Something learned or tried here maps straight back to the real app.                                                                                       |
| Extracted 472 api routes from keeper-app's source: 205 work, 267 answer 501           | A route that is missing says so by name, so it is not mistaken for a broken one. The list comes from a script that matched the source, not a running api. |
| Created all 118 page addresses, 88 of them placeholders or redirects                  | Links and navigation keep keeper-app's shape while the content is left out.                                                                               |
| One shared password (`APP_PASSWORD`) in place of Firebase and every second step       | It was asked for, and one value keeps every locked step walkable by hand. Roles and case sharing are still enforced, so each desk behaves as itself.      |
| Put 18 outside services behind one simulator that logs each call and can fail or wait | No accounts, keys or network are needed, and error paths can be tried on purpose.                                                                         |
| Added the `/sim` page                                                                 | Deliveries, text replies and notary sessions come from outside. Something has to play that part.                                                          |
| Placeholder clocks, letters and terms, marked as simulated                            | Copied law would go stale here and could be mistaken for advice.                                                                                          |
| Two Postgres databases, rows stored as JSON, with an in-memory fallback               | Keeps the app and identity split and the table names without copying the full schema. Memory needs no setup for tests and development.                    |
| A scheduler process for the four jobs                                                 | Google Cloud Scheduler is not available on a dedicated server. The hours for the calendar and source jobs were chosen here.                               |
| One forwarding `/api` route and a session cookie in the web app                       | Only the web port has to be reachable. The cookie is not marked `Secure` because the server runs plain http.                                              |
| A small plain-text PDF writer                                                         | Avoids installing Chromium on the server.                                                                                                                 |
| Docker Compose, and systemd units as the other way to run it                          | Either suits a dedicated server. The api and Postgres are not published to the network.                                                                   |

### Problems found and fixed while testing

- The proxy used `URL.parse`, which Node 20 does not guarantee. It now uses `URL.canParse` and `new URL`.
- A malformed `%` in an address made the proxy throw. It now answers 404.
- Long headings made two pages scroll sideways at phone width. Headings now wrap.
- The calendar file link failed lint. It is now marked as a download.

### How it was checked

In WSL (Ubuntu 26.04, Node 20.20.2, Postgres 18.6), with tools installed under the user account and no root:

| Check                                                                              | Result                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------- |
| Fresh copy: frozen install, format, types, lint, build                             | Passed                                        |
| Automated tests                                                                    | 186 passed with Postgres, 161 on memory alone |
| 11 bugs planted one at a time in the api and storage                               | All caught by the tests                       |
| Headless Chromium through every desk, then all 118 pages at 375 px                 | 29 of 29 steps, no requests to other sites    |
| Production run: smoke test, restart, shutdown, one process dying                   | Passed, and data survived the restart         |
| Open connections, looked at once after a smoke test                                | None left the machine                         |
| systemd units, run under a normal user with paths and ports changed                | Passed, and the api came back after `kill -9` |
| The Dockerfiles' steps run by hand in an Alpine root filesystem, then smoke tested | Passed                                        |
| `docker compose config`                                                            | Valid                                         |

The browser walk and the planted-bug script were one-off tools and are not in the repo.

### Still open

- **`docker compose up` has not been run.** Docker was not enabled for the WSL distro. The image builds, compose network, startup order and Postgres 17 container are untested, so run `scripts/smoke-test.sh` after the first `scripts/up.sh`.
- The systemd units have not run as system services at `/opt/automation-testing` under the `keeper` user.
- There are no GitHub Actions. The earlier workflow files went with the reset and were not replaced.
- The mobile app, the Outlook add-in, translations and Keeper's full design are not here.

## 2026-11-30: Added a prerequisite installer

### What was asked

A shell program that installs any prerequisites.

### What was done and why

`scripts/install-prereqs.sh` sets up a server for either way of running the app. `--check` reports what is missing and changes nothing.

| What                                                                                                                                     | Why                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Docker Engine and Compose by default, Node, pnpm and Postgres with `--native`                                                            | The README has two ways to run the app, and a server needs only one.                                                      |
| Docker from Docker's own repository                                                                                                      | Distribution packages often lack the Compose plugin.                                                                      |
| Node 22 from nodejs.org, checked against its checksum list                                                                               | Node 20 no longer gets security fixes. The app still accepts 20. Linked at `/usr/bin/node`, where the systemd units look. |
| `--native` makes the `keeper` user, a Postgres role with a random password, two databases and `/etc/keeper.env` (root only)              | These are what the systemd units expect. `APP_PASSWORD` starts as `keeper`, so change it.                                 |
| Stops, with a reason, at an old Node, another pnpm, a Docker without Compose, or an existing role, database or env file it does not know | It should never replace or take over something another program on the server uses.                                        |
| Joining the `docker` group only with `--docker-group`                                                                                    | That group is equivalent to root.                                                                                         |
| A 90 second limit on waiting for the machine to finish starting                                                                          | Starting a service during a stuck boot waits for ever. Testing hit this.                                                  |

### Problems found and fixed while testing

- `--check` left out the line about the `keeper` user.
- A failed download ended the script without saying why.
- The script hung on a machine whose boot was stuck.

### How it was checked

As root in throwaway WSL distros, never in the everyday one:

| Check                                                   | Ubuntu 24.04 | Debian 13 | Fedora 44 | AlmaLinux 9 |
| ------------------------------------------------------- | ------------ | --------- | --------- | ----------- |
| Docker install, then again with nothing changed         | Passed       | Passed    | Passed    | Passed      |
| `--native` install, then again with nothing changed     | Passed       | Passed    | Passed    | Passed      |
| `scripts/up.sh`, smoke test, down and up with data kept | Passed       | Not run   | Not run   | Not run     |
| Build, the shipped systemd units at `/opt`, smoke test  | Passed       | Not run   | Not run   | Passed      |

Also: refused without root, refused an unknown option, and stopped at a stuck boot. This closes two items the section above left open: `docker compose up`, and the systemd units as system services.

### Still open

- The other refusals (old Node, other pnpm, Docker without Compose, existing role, database or env file, no network) and `--docker-group` were written and **not tested**. The run that would have tested them was blocked by a permission check.
- arm64, Rocky, CentOS Stream and RHEL were not tested. Alpine, Arch and openSUSE are not supported.
- The automated tests have run on Node 20. On Node 22, only the build and the smoke test have.
- If Postgres setup fails between making the role and writing `/etc/keeper.env`, the next run stops and the file has to be written by hand.

## 2026-12-01: Added an issue triage script

### What was asked

A Python script that reads the repo's issues and projects, counts the ones assigned to the signed-in git user and the unassigned ones, lets the user edit their own, then has them triage the unassigned ones.

### What was done and why

Run `python scripts/triage-issues.py` in a terminal. It needs Python 3.9 or later and git. Unlike the app, it calls GitHub, and its edits are real.

| What                                                              | Why                                                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Uses git's own GitHub sign-in                                     | The request was the user signed in to git, and the GitHub CLI is not installed.                     |
| Step 1 ends only on `done`                                        | Leaving it is the user's choice, even when the list is empty.                                       |
| Step 2 ends on `delay-triaging-unassigned-issues`, or on an empty list | Leaving early has to be deliberate. An issue leaves the list when it is assigned or closed.    |
| Each edit is sent at once, waited for, and read back              | Edits are in place and blocking, and the screen shows what GitHub holds.                            |
| Labels and assignees change one at a time                         | Other people's changes are not overwritten.                                                         |
| `GH_TOKEN` is accepted if it belongs to the same account          | Projects need the `project` scope, and git's sign-in has only `gist`, `repo` and `workflow`.        |

### How it was checked

- 26 walks through the menus against a fake GitHub, all passed. The fake is not in the repo.
- A read-only run against this repo, which has no issues. The issue query also ran against a public repo's issues.
- The name of every change it sends, and its fields, against GitHub's schema.

### Still open

- **No edit has been made on the real GitHub**, and projects have not been read from it.
- Not run on Linux or macOS. Only Python 3.15 on Windows.
- It reads the number of comments, not their text, and edits only open projects.
- Closing the terminal window ends the script. No script can prevent that.

## 2026-12-01: Issue triage goes on by itself when nothing is assigned

Step 1 of `scripts/triage-issues.py` now goes on to triage when its list is empty, at the start or after an edit empties it. It used to wait for `done`. The change was asked for, because there is nothing to edit on an empty list. Closed issues do not hold the step open unless they are being shown. Checked against the fake GitHub; still not run with a real edit.

## 2026-12-01: The issue script can create issues

Asked for: a way to create a task or issue if wanted. `scripts/triage-issues.py` now offers it once after the counts, and as `n` in both lists. The prompt after the counts is there because both lists can be empty, and then neither step stops to ask anything.

It asks for a title, a one-line description, a type (such as Task, where the repo has types) and an assignee, then for a `y` before sending. The new issue's menu opens next, for labels, projects and the rest. A failed send is never repeated by itself, since the issue may have been made.

Checked: 14 walks for this and the 30 before it, against a fake GitHub, and the create call's fields against GitHub's schema. Still open: the script's create has not been run on the real GitHub.

## 2026-12-01: Triage goes through the issues by itself

Asked for: triage should go through the unassigned issues by itself, and the cancel phrase should stop it. Step 2 of `scripts/triage-issues.py` now opens each open unassigned issue in turn, where it used to show a list to pick from.

An issue that gets assigned or closed is done, and the next one opens. Blank skips to the next one. After the last, the issues are read again and any still unassigned come round again, so skipping cannot be a way out. `delay-triaging-unassigned-issues` now stops triage from every prompt in the step. Work already sent stays sent. Ctrl+C stays on the same issue. `n` still creates an issue, and `r` is gone from this step because each round reads again.

Checked: 60 walks against a fake GitHub, 16 of them new, and a read-only run against this repo, projects included. Still open: no triage by this version on the real GitHub.

## 2026-12-01: The issue script reads the repo it is launched from

Asked for: the repo should come from the working directory. `scripts/triage-issues.py` now uses the `origin` of the folder it is launched from, subfolders included, where it used to use the folder the file is in. One copy can serve any repo. `--repo owner/name` still overrides it. Outside a GitHub repo it stops and names the folder.
