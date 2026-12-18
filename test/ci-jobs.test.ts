import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { jobsFor } from "../scripts/ci-jobs.mjs";

const ALL = { os: true, page: true, remote: true, scan: false };
const RELEASE = { ...ALL, scan: true };
const ALL_BUT_OS = { os: false, page: true, remote: true, scan: false };

describe("jobsFor", () => {
  it.each([
    ["remote/src/app.ts", { os: false, page: false, remote: true, scan: false }],
    ["remote/guide/vps.md", { os: false, page: false, remote: true, scan: false }],
    // the website shows these
    ["README.md", { os: false, page: true, remote: false, scan: false }],
    ["guide/dashboard.md", { os: false, page: true, remote: false, scan: false }],
    [".changes/v0.18.1.md", { os: false, page: true, remote: false, scan: false }],
    ["site/index.html", { os: false, page: true, remote: false, scan: false }],
    ["test/tools.test.ts", { os: true, page: true, remote: false, scan: false }],
    // the remote server has this code inside
    ["src/remote.ts", ALL],
    ["prompts/train-today.md", ALL],
    ["types/remote.d.ts", ALL],
    ["scripts/third-party-notices.mjs", ALL],
    ["pnpm-lock.yaml", ALL],
    ["package.json", ALL],
    [".github/workflows/ci.yml", ALL],
    // the scan of the image: for a release, a new base image, and the scan itself
    [".version", RELEASE],
    ["remote/Dockerfile", { os: false, page: false, remote: true, scan: true }],
    ["remote/test/scan.sh", { os: false, page: false, remote: true, scan: true }],
    ["remote/Dockerfile.md", { os: false, page: false, remote: true, scan: false }],
    ["docs/.version", ALL],
    // a place that nobody decided about, and names that only look like a known one
    ["new-folder/x.ts", ALL],
    ["remote.ts", ALL],
    ["src/remote/x.ts", ALL],
    ["src/README.md", ALL],
  ])("%s", (file, jobs) => {
    expect(jobsFor([file])).toEqual(jobs);
  });

  it("runs a job when one of many files can change its result", () => {
    expect(jobsFor(["remote/src/app.ts", "README.md"])).toEqual(ALL_BUT_OS);
    expect(jobsFor(["guide/a.md", "site/b.css", "src/index.ts"])).toEqual(ALL);
    // the files of a release
    expect(jobsFor([".changes/v1.md", ".version", "CHANGELOG.md", "package.json"])).toEqual(
      RELEASE,
    );
  });

  it("runs every job without a list of files", () => {
    expect(jobsFor([])).toEqual(RELEASE);
  });
});

/**
 * The environment without the variables of Git. Git sets GIT_DIR for a hook, and the pre-push hook runs these
 * tests: with it, the commands below would write into the repository of the project.
 */
const cleanEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

/** A repository as CI has it: HEAD is the merge commit, and its first parent is main. */
function merged(
  change: (git: (...args: string[]) => void, put: (file: string, text: string) => void) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), "ci-jobs-"));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const git = (...args: string[]) => {
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t.test", "-c", "commit.gpgsign=false", ...args],
      { cwd: dir, env: cleanEnv(), stdio: "ignore" },
    );
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "--no-verify", "-m", "x");
  };
  git("init", "-b", "main");
  put("src/a.ts", "a long enough text, so that git sees a move as a rename\n");
  commit();
  git("checkout", "-b", "pr");
  change(git, put);
  commit();
  git("checkout", "main");
  // main went on: this file is not a change of the pull request
  put("main-only/other.ts", "other");
  commit();
  git("merge", "--no-ff", "--no-verify", "-m", "merge", "pr");
  return dir;
}

describe("the command that CI runs", () => {
  const script = resolve("scripts/ci-jobs.mjs");
  function run(cwd: string, event: string) {
    const output = join(cwd, "output");
    const env = { ...cleanEnv(), GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output };
    const shown = execFileSync(process.execPath, [script], { cwd, env, encoding: "utf8" });
    expect(readFileSync(output, "utf8")).toBe(shown);
    return shown;
  }

  it("sees only the files of the pull request, also one with special characters", () => {
    const dir = merged((_, put) => put("remote/größe 1.ts", "x"));
    expect(run(dir, "pull_request")).toBe("os=false\npage=false\nremote=true\nscan=false\n");
  });

  it("leaves the repository of a Git hook alone", () => {
    const hook = mkdtempSync(join(tmpdir(), "hook-"));
    vi.stubEnv("GIT_DIR", hook);
    try {
      const dir = merged((_, put) => put("remote/x.ts", "x"));
      expect(run(dir, "pull_request")).toBe("os=false\npage=false\nremote=true\nscan=false\n");
      expect(readdirSync(hook)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sees the old place of a file that moved", () => {
    const dir = merged((git, put) => {
      put("site/keep.txt", "x");
      git("mv", "src/a.ts", "site/a.ts");
    });
    // only site/ would skip the remote job, but src/ lost a file
    expect(run(dir, "pull_request")).toBe("os=true\npage=true\nremote=true\nscan=false\n");
  });

  it("runs every job for a push, without a look at the files", () => {
    const dir = merged((_, put) => put("remote/x.ts", "x"));
    expect(run(dir, "push")).toBe("os=true\npage=true\nremote=true\nscan=true\n");
  });
});
