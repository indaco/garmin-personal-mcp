# Contributing

garmin-personal-mcp is a read-only MCP server for the official Garmin Connect Personal API,
written in TypeScript. This file tells you how to make a change, and which rules each change must
obey. If a change cannot obey a rule, describe the trade-off in the PR. Do not relax the rule
without a word.

## How to contribute

For all changes larger than a typo or a one-line fix, **open an issue first**. A short
discussion before the work prevents a long discussion in the PR review.

**Branch names.** Use a [Conventional Commits](https://www.conventionalcommits.org/) prefix that
matches the change: `feat/`, `fix/`, `refactor/`, `perf/`, `chore/`, `docs/`, `test/`, `ci/`,
`build/`.

**Commit messages.** Use a Conventional Commits header (`type(scope): subject`). Keep the body
short, and explain _why_, not _what_.

**Pull requests.** Open all PRs against `main`. Write the PR title as a Conventional Commits
header of fewer than 70 characters. Fill in each section of the PR template, and write `- None`
when a section does not apply. In the description, describe the change that a user sees. Do not
write a list of changed files, because the diff shows them.

> [!NOTE]
> **AI-assisted contributions are welcome.** You can write a PR with Claude, Copilot or a similar
> tool. But you must read the diff, understand what the change does, and accept it as your own
> work. [AGENTS.md](AGENTS.md) gives the rules to your coding agent.

## Out of scope

Maintainers close PRs against these boundaries without a long discussion. If a boundary seems
wrong, open an issue _before_ you write code.

- **Write access.** The server is read-only. It does not create, change or delete data in Garmin
  Connect.
- **Other Garmin APIs.** The server uses only the official Personal API, with a personal API key.
  It does not sign in with a user name and password, and it does not read the private API of the
  Garmin Connect web app. The one exception is the public exercise catalogue, which the server
  gets without a token.
- **Data that the Personal API does not have.** For example VO2 max or training readiness. The
  dashboard calculates an estimate and labels it.

## Development environment

You need three tools: Node.js 22 or later, pnpm, and [prek](https://prek.j178.dev) for the git
hooks. Get them in one of two ways:

- **With [devbox](https://www.jetify.com/devbox)**: run `devbox shell` in the repository. It gives
  you Node 26, pnpm and prek.
- **Without devbox**: install Node.js, then run `npm install -g pnpm`. To install prek, follow the
  instructions on the prek website.

In the two cases, pnpm uses the version in the `packageManager` field of `package.json`. CI uses
the same version.

```bash
git clone https://github.com/indaco/garmin-personal-mcp.git
cd garmin-personal-mcp
devbox shell             # with devbox only
pnpm install
pnpm build               # writes dist/index.js, dist/dashboard.html, dist/year-card.html and THIRD-PARTY-NOTICES.md
prek install             # the git hooks: format and lint on commit, typecheck and tests on push
```

A push that changes `remote/`, `src/`, `prompts/`, `package.json` or `pnpm-lock.yaml` also builds the
root package, and then builds, typechecks and tests `remote/`. This needs Node.js 24 or later. A push
that only deletes files does not run these checks, but CI does.

### Run your build in a client

To try a change before a release, use your build in place of the npm package. In the client
configuration, use `node` with the absolute path of `dist/index.js` in place of
`npx -y @indaco/garmin-personal-mcp@latest`:

```json
{
  "mcpServers": {
    "garmin-personal": {
      "command": "node",
      "args": ["/absolute/path/to/garmin-personal-mcp/dist/index.js"]
    }
  }
}
```

In Claude Code: `claude mcp add garmin-personal --scope user -- node /absolute/path/to/dist/index.js`.
Remove the npm version first, because the two servers have the same name.

To check that your build starts, send it one `initialize` request. It must answer with one JSON
line and write nothing else to stdout:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
  | node dist/index.js
```

The command sends the first message of each client, then the server stops. The server does not
call Garmin, so you do not need an API key.

| Output                                                      | Meaning                                                                |
| ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| One JSON line with `"serverInfo":{"name":"garmin-personal"` | The build is correct.                                                  |
| An error on stderr                                          | The build does not start. Read the error, then run `pnpm build`.       |
| Text before the JSON line                                   | Code in `src/` writes to stdout. The clients cannot read the messages. |
| No output, and the command does not stop                    | The server does not answer. Stop it with Ctrl-C.                       |

## Code map

Where each part of the server and the page is.

| File                                 | Content                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `src/index.ts`                       | the entry point: the stdio server, or a command of `src/cli.ts`                      |
| `src/cli.ts`                         | the `info`, `doctor`, `setup`, `refresh`, `schedule` and `year-card` commands        |
| `src/server.ts`                      | the MCP server with its tools and prompts                                            |
| `src/api-client.ts`                  | HTTP, the token and the retries                                                      |
| `src/tools.ts`, `src/fit.ts`         | the tools and the .FIT decoder                                                       |
| `src/dashboard.ts`                   | the `getDashboardData` tool and its cache                                            |
| `src/dashboard-page.ts`              | `writeDashboard` and `editDashboard`: the page file and its blocks                   |
| `src/schedule.ts`                    | `scheduleDashboardRefresh`: the cron, and the job for each system                    |
| `src/year-review.ts`                 | `getYearReview`: the recap of a year from the cache, and its fill                    |
| `src/year-card.ts`                   | `showYearCard` and the card writer behind the `year-card` command                    |
| `src/card/`                          | the year card page: slides, styles, the image and the video                          |
| `src/digest.ts`                      | the digest of the data for the coach notes                                           |
| `src/analytics/`                     | the calculations that the page and the digest share. No I/O: the lint refuses it     |
| `src/page/`                          | the dashboard page: app, layout, widgets, themes and texts                           |
| `src/prompts.ts`                     | the prompts. The prompt texts are in `prompts/`.                                     |
| `src/skills.ts`                      | the coaching skills over MCP, built from the files in `prompts/`                     |
| `src/confirm.ts`                     | asks the user in a form, for example before a write that has no undo                 |
| `src/dates.ts`                       | the days: today, a day plus some days, and the default year of a review              |
| `src/key-file.ts`                    | the check of who can read a file, and a path written for a shell                     |
| `src/private-fields.ts`              | takes the user's ids and profile details out of tool results                         |
| `src/config.ts`, `src/log.ts`        | the settings and the log                                                             |
| `scripts/build-template.mjs`         | writes `dist/dashboard.html` and `dist/year-card.html`                               |
| `scripts/ci-jobs.mjs`                | selects the CI jobs of a pull request from the places of its files                   |
| `scripts/third-party-notices.mjs`    | writes `THIRD-PARTY-NOTICES.md` after each build, also the one in `remote/`          |
| `scripts/fill-dashboard-fixture.mjs` | fills `dist/dashboard.html` with a data file, for screenshots and checks             |
| `scripts/demo-dashboard.mjs`         | writes the demo of the website in `dist-site/demo/`: sample data and the filled page |
| `scripts/demo-gif.mjs`               | records `assets/dashboard.gif` and `assets/dashboard-chat.webp` from the demo data   |
| `scripts/demo-stamp.mjs`             | the hash of the inputs of the demo images, in `assets/dashboard.gif.sha256`          |
| `scripts/rerun-lost-job.mjs`         | starts the macOS job of CI again when GitHub had no runner for it                    |
| `site/`                              | the project website: template, partials, styles, script and public files             |
| `scripts/build-site.mjs`             | writes `dist-site/`: the website, with facts from code, README and `.changes/`       |

## The remote server

`remote/` is a second package, `@indaco/garmin-personal-mcp-remote`: an HTTPS server with a login around
the MCP server. It is a preview. A release publishes its Docker image, and no npm package. It
needs Node.js 24 or later.

The compose files use the published image. To run your own build, from the root of the repository:

```bash
pnpm build
(cd remote && pnpm build)
docker build -f remote/Dockerfile -t garmin-personal-mcp-remote .
cd remote
GARMIN_REMOTE_IMAGE=garmin-personal-mcp-remote docker compose up -d
```

| File                   | Content                                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/remote.ts`        | the MCP server as one function, with the allowed tools and prompts. No login                                                                       |
| `remote/src/app.ts`    | the HTTP server, the login (`oidc-provider`), the sign-in page and the token gate                                                                  |
| `remote/src/body.ts`   | reads the answer of another site, up to a limit                                                                                                    |
| `remote/src/clock.ts`  | the time zone of the days, and the check of `TZ`                                                                                                   |
| `remote/src/log.ts`    | the limit of calls in a minute, and the guard that keeps the text of errors and libraries out of the log                                           |
| `remote/src/page.ts`   | the look of the sign-in page, with the colours and the logo of the website                                                                         |
| `remote/src/store.ts`  | who has access: one SQLite file, with hashes in place of tokens                                                                                    |
| `remote/src/state.ts`  | the password and the keys, made by `setup`, and the sign-in that can go on                                                                         |
| `remote/src/main.ts`   | the commands: `setup`, `serve`, `allow`, `clients`, `activity`, `revoke`, `doctor`, `restore`, `version`, `help`                                   |
| `remote/src/doctor.ts` | the checks of `doctor`, which change nothing                                                                                                       |
| `remote/src/copies.ts` | the copies of the dashboard, and `restore`                                                                                                         |
| `remote/test/`         | the unit tests, with the attacks on the login; `e2e/` runs the real commands, `image.sh` the Docker image, and `scan.sh` looks for its known flaws |
| `remote/guide/`        | the guide for the people who run the server                                                                                                        |

Build in the root first, then run these commands in `remote/`:

```bash
pnpm build               # dist/main.js and THIRD-PARTY-NOTICES.md
pnpm typecheck
pnpm test:coverage       # the login, the storage and the state
pnpm test:e2e            # the real commands, an MCP client and the sign-in page in Chromium
```

The e2e tests need openssl and the Chromium headless shell. The tests use a fake Garmin and copies of
the client documents, and reach no real service.

## Before you submit

Run these commands before you open the PR. CI runs lint, typecheck, test and build on Node 22, 24
and 26, and the page tests one time on Node 26.

In a pull request, CI skips the jobs that the changed files cannot affect, for example the page tests
after a change only in `remote/`. The rules are in `scripts/ci-jobs.mjs`. A push to `main` runs every job.

```bash
pnpm lint                # Oxlint, then an Oxfmt check
pnpm typecheck           # tsc --noEmit
pnpm test                # Vitest
pnpm test:coverage       # Vitest with coverage, report in coverage/
pnpm build               # tsdown, the page template, then the third-party notices
pnpm build:site          # the website in dist-site/, after the build
pnpm test:page           # the dashboard page and the website in headless Chromium, after both builds
pnpm test:e2e            # the built commands on this system, with a fake Garmin, after the build
```

`pnpm test:page` needs the Chromium headless shell. Install it one time:

```bash
pnpm exec playwright-core install --only-shell chromium
```

`pnpm test:coverage` fails when the unit coverage goes below the floor in `vitest.config.ts`: 100%
of statements, functions and lines, and 98% of branches. Test new code in the same change. When the
coverage goes up, raise the floor in that change too.

`pnpm fmt` corrects the format. `pnpm guide` writes the generated parts of `guide/` and the tool and prompt lists in `test/fixtures/`.

The README and the website show the same demo, `assets/dashboard.gif`. `pnpm demo` records it from
the data of the website demo, with `assets/dashboard-chat.webp`, the page in a chat on the website.
It writes the hash of their inputs to `assets/dashboard.gif.sha256`.
The inputs are the page sources, the English texts and the demo scripts. After a change to them, the
site test and `pnpm build:site` fail until you record the images again. `pnpm build:all` records
them only when the inputs changed. Recording needs the build and ImageMagick. Commit the images and
the hash file. The demo data ends on a fixed date, `DEMO_END` in `scripts/demo-dashboard.mjs`.

The notices have no versions: `THIRD-PARTY-NOTICES.md` changes only when a bundled package is new or gone, or
its license text or a copyright line changed, for example a new year. Then commit the file that the build writes. CI fails when the file does not match
the bundle.

## Rules for each change

- **stdout carries only MCP messages.** The client reads JSON-RPC from stdout. Do not use
  `console.log` in `src/`. Use `log()` from `src/log.ts`, which writes to the log file. Only the
  `info`, `doctor`, `setup`, `refresh`, `schedule` and `year-card` commands, which are not MCP, write their result
  to stdout.
- **The API key and the access token stay secret.** Do not write them to the log, to an error
  message or to a tool result. The tests check this.
- **The token goes only to the Personal API host.** `garminGet` accepts only a relative path. Keep
  this check when you add a tool.
- **The prompts never invent data.** A failed call shows as "n/a". Keep this rule when you edit a
  file in `prompts/`.
- **The names stay stable.** Tool names, prompt names, arguments and output fields are a contract
  with the prompts and with the dashboards that users already have. A change to them needs an
  issue first.
- **The dashboard cache keeps its format.** Other servers can use the same data folder.
- **The README lists each tool, prompt and environment variable.** `guide/prompts.md` documents each
  prompt argument, and `guide/year-review.md` those of `year-review`. Update them in the same PR. Do
  not put the details of a prompt in the README.
- **The guide has an index.** A new, renamed or removed page in `guide/` changes its line in
  `guide/README.md`.
- **Client-neutral text.** The server runs in every stdio MCP client. Text that a user or a model
  reads (README, guides, page texts, prompts, tool descriptions) says "your assistant" or "the
  assistant". Name a client only for its own steps (install, configuration, slash commands) and for
  measurements made with it.
- **Name the clients of a feature that only some clients show**, such as the dashboard in the chat.
  Write "tested" only for a client that you tried. Mark the others "not tested". Do not write "some
  assistants".
- **Dependencies are the latest versions.** Runtime libraries are dev dependencies, because tsdown
  bundles them into `dist/index.js`, and `npx` installs nothing else.
- **Strict types.** Give unknown data the type `unknown` and narrow it. The only `any` in `src/` is
  the decoded .FIT message in `src/fit.ts`. Use string-literal unions in place of `enum`, and named
  exports. Correct the code, not `tsconfig.json`, when it does not compile. Do not use `@ts-ignore`.

## Tests

Write the test first for each change that adds logic. Put tests in `test/`, with the name of the
module that they test (`test/tools.test.ts` for `src/tools.ts`).

- **No real .FIT files.** A real .FIT file can have a GPS track. Make the .FIT file in the test
  with `fitFile()` from `test/fit-file.ts`.
- **No real Garmin calls.** Mock `fetch`, or give the code a mocked API client.
- **No writes to your home folder.** Use a temporary folder for the data folder, and set `HOME`
  for tests of the log.
- **No waits in real time.** Use `vi.useFakeTimers()`. Two exceptions: a wait of 0 ms that lets promise
  callbacks run, as in `test/page/mcp-app.test.ts`, and the test "waits for a command that closes
  its input and goes on" in `test/schedule.test.ts`, which waits 300 ms in a child process because
  a real pipe is the point.
- **Synthetic page data.** The page tests use the synthetic data in
  `test/fixtures/dashboard-data.json`.

## Add a widget

1. Add the widget to `src/page/catalogue.ts`: its id, the key of its title, its types and its width.
2. Add an English description of more than 20 characters to `ABOUT` in
   `src/page/catalogue-about.ts`. The assistant and the widget guide read it.
3. Add the title to every catalogue in `src/page/i18n/locales/`.
4. Put its calculations in a module of `src/analytics/` (for example `metrics.ts`), with a test in
   `test/analytics/`. A value that the coach prompts also need goes into the digest
   (`src/digest.ts`) from the same function: a widget or a prompt never computes it again.
5. Register it in a file of `src/page/widgets/` with `register({ id, render })`.
6. Add a page test in `test/e2e/` if it has controls or a chart.
7. Run `pnpm guide` to write the widget catalogue in `guide/widgets.md`.

## Add a language

[guide/languages.md](guide/languages.md) gives the procedure. The tests make sure that the new
catalogue has every key and every placeholder of English.

## Release

Release from an up-to-date `main` with a clean tree.

1. Run `pnpm lint && pnpm test`.
2. Branch protection blocks a push to `main`, so make a branch `chore/release-vX.Y.Z`.
3. Run `sley bump auto`. In `.changes/<TAG>.md`, write the [highlights](#highlights) and paste the
   [upgrade text](#upgrade-text) below them, above the first changelog heading. A test fails without
   them. Then run `sley changelog merge`, which copies the file into `CHANGELOG.md`.
4. Commit `.version`, `package.json`, `CHANGELOG.md` and `.changes/` as `chore(release): vX.Y.Z`,
   push the branch and open the PR with the same title: the squash merge uses the title as the commit
   message.
5. After the merge, switch to `main` and pull. The tag must point to the release commit on `main`.
6. Run `sley tag create --push`.
7. After the Release run is green, deploy the website. No workflow does this, and the What's new
   page shows only the releases of the last deploy.

The first version, 0.1.0, was published by hand. Its notes in `.changes/v0.1.0.md` are written by
hand, because `sley bump` writes the notes file and 0.1.0 needs no bump.

The Release workflow checks the tag and runs the checks on Linux, macOS and Windows. Then it publishes
two things that do not wait for each other:

- the main package, to npm with trusted publishing. It skips a version that is already there. It creates
  the GitHub Release from `.changes/<TAG>.md`. As a last check, it installs the published version with
  `npx`.
- the Docker image of the remote server, `ghcr.io/indaco/garmin-personal-mcp-remote`, with the version
  and as `latest`. The remote server has no npm package.

If `tag-validate`, `build`, `check` or `os` fails, nothing was published. Delete the tag
(`git push --delete origin <TAG>`, `git tag -d <TAG>`), fix the problem and tag again. If the cause is not
in the code, for example a network error, re-run the failed jobs instead.

If only a job of the image fails (`image`, `image-arm64`, `image-scan` or `publish-image`), the npm package is
published without the image. Re-run the failed jobs, or fix the problem in the next patch version. The
error "cannot tell if ... is published" comes from `publish-image`: it accepts only a clear answer that
the version is not there.

The job `image-scan` looks for known flaws in the image with Grype (`remote/test/scan.sh`). It stops the
image only for a High or Critical flaw that has a fix. Its log shows all the others. CI runs the same scan
for a PR that changes `.version` or `remote/Dockerfile`, so a release PR shows the flaw before the tag.
Correct it there: update the pinned base image in `remote/Dockerfile`.

If a new flaw stops the image after the tag, release the next patch version with the update. Do this also
when npm has the current version: a re-run builds the old commit of the tag again.

The scan sees Node.js and the system libraries. It does not see the libraries inside the bundled JavaScript
files, such as the login library. For these, the step "Audit the libraries" runs `pnpm audit` at the same
moments and with the same rule. It also checks the build and test tools, so a flaw in a tool can stop the
image too. Correct it with an update of the library.

No tool updates the version of the scanner in `remote/test/scan.sh`: update it by hand. The scanner downloads
the newest list of flaws at each run.

After a publish, a version cannot be replaced. Fix forward with a new patch version, and use
`npm deprecate` for a bad one.

### Highlights

The website shows the highlights on its What's new page, for readers who do not use GitHub. Write
for these readers: tell what they can do now, not how the code changed.

```markdown
### Highlights

One line that gives the themes of the release.

- **A bold lead-in.** What the reader can do now.
```

The page shows the text from `### Highlights` to the next heading or `---`. It accepts paragraphs,
`- ` bullets, `**bold**`, `` `code` `` and `[links](https://...)`. Other Markdown stops the build of
the website.

### Upgrade text

Each release note has this text. It goes in `.changes/<TAG>.md`, not only on GitHub, because a new
run of the Release workflow replaces the GitHub text with that file.

````markdown
#### Upgrading

If your client configuration has `@latest`, restart the client to get this release:

- Claude Code: start a new session.
- Claude Desktop: quit the client, then start it again.

If the configuration has a fixed version after the package name, the client keeps that version. Change the version to `@latest`, then restart the client.

A release can add functions to the dashboard and correct problems in it. These changes also apply to your existing pages. To get them, update the page. Use the `/mcp__garmin-personal__training-dashboard-update` prompt or this command:

```bash
npx -y @indaco/garmin-personal-mcp@latest refresh
```

This command updates `garmin-dashboard.html` and removes its coach notes. The prompt writes new notes. For another page, add its file name to the command. A scheduled refresh does the same update.

The update keeps your layout, custom widgets, languages and page settings. For more data, see [Update the page code after a release](https://github.com/indaco/garmin-personal-mcp/blob/main/guide/dashboard.md#update-the-page-code-after-a-release).

If you are new to garmin-personal-mcp, see the [quick start](https://github.com/indaco/garmin-personal-mcp#quick-start).

---
````

## License

garmin-personal-mcp uses the [MIT License](LICENSE). When you submit a contribution, you agree to
license it under the same terms.
