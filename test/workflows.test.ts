import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jobsFor } from "../scripts/ci-jobs.mjs";

/**
 * The text of the release gate. A workflow cannot run in a test, but a release must not publish
 * before the checks of every system pass, and the os job of the release must stay a copy of the
 * one in ci.yml.
 */

const read = (name: string) =>
  readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8").split(/\r?\n/);

/** The lines of a job: from `  <name>:` up to the next job or the comment above it. */
function job(lines: string[], name: string): string[] {
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `job ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((l, i) => i > start && /^ {2}(#|\w[\w-]*:)/.test(l));
  return lines.slice(start, end === -1 ? undefined : end);
}

/** The lines of the steps; the `if` of the job itself has 4 spaces, and only ci.yml has one. */
const steps = (j: string[]) => j.filter((l) => /^\s{6,}(- name:|- uses:|run:|if:|shell:)/.test(l));

const exclude = (j: string[]) => j.filter((l) => /^\s+(exclude:|- \{ os:)/.test(l));

const release = read("release.yml");
const ci = read("ci.yml");
const scanner = readFileSync(new URL("../remote/test/scan.sh", import.meta.url), "utf8");
const releaseOs = job(release, "os");
const ciOs = job(ci, "os");

/** Each job under `jobs:`, with its `timeout-minutes` lines at the level of the job. */
const limits = (lines: string[]) =>
  lines
    .slice(lines.indexOf("jobs:") + 1)
    .flatMap((l) => /^ {2}([\w-]+):\s*$/.exec(l)?.[1] ?? [])
    .map((name) => ({
      name,
      set: job(lines, name).filter((l) => /^ {4}timeout-minutes:/.test(l)),
    }));

// a hang must not hold a runner for the 6 hours of GitHub's default
describe("job time limits", () => {
  it.each([
    ["ci.yml", ci, 5],
    ["release.yml", release, 11],
  ])("gives each job of %s one limit of at most 90 minutes", (_, lines, atLeast) => {
    const jobs = limits(lines);
    expect(jobs.length).toBeGreaterThanOrEqual(atLeast);
    const bad = jobs.filter(({ set }) => {
      const n = Number(/^ {4}timeout-minutes: (\d+)$/.exec(set[0] ?? "")?.[1]);
      return !(set.length === 1 && n > 0 && n <= 90);
    });
    expect(bad.map((j) => j.name)).toEqual([]);
  });

  // at least 3 times the slowest run seen; the CI values stay under the 90 minutes of rerun-lost-job.yml
  it.each([
    ["ci.yml", ci, { changes: 5, check: 20, os: 30, page: 30, remote: 20 }],
    [
      "release.yml",
      release,
      {
        "tag-validate": 10,
        build: 30,
        check: 20,
        os: 30,
        image: 45,
        "image-arm64": 45,
        "image-scan": 20,
        "publish-image": 20,
        publish: 15,
        "release-notes": 10,
        "install-smoke": 25,
      },
    ],
  ])("has the chosen limits in %s", (_, lines, minutes) => {
    expect(
      Object.fromEntries(
        limits(lines).map(({ name, set }) => [name, Number(set[0]?.split(": ")[1])]),
      ),
    ).toEqual(minutes);
  });
});

describe("release workflow", () => {
  it("publishes only after every check, and npm does not wait for the image of the preview", () => {
    const checks = "    needs: [build, check, os, image, image-arm64, image-scan]";
    expect(job(release, "publish-image")).toContain(checks);
    expect(job(release, "publish")).toContain("    needs: [build, check, os]");
    expect(job(release, "release-notes")).toContain("    needs: publish");
  });

  it("runs each command of the remote job of ci.yml before it builds the image", () => {
    const image = job(release, "image").join("\n");
    const names = job(ci, "remote").flatMap((l) => /^ {6}- name: (.+)$/.exec(l)?.[1] ?? []);
    const only = new Set(["Upload coverage to Codecov", "Docker image", "Scan the Docker image"]);
    for (const name of names.filter((n) => !only.has(n))) {
      expect(image).toContain(`- name: ${name}\n`);
    }
    expect(names.length).toBeGreaterThan(only.size + 5);
    expect(image.indexOf("test:e2e")).toBeLessThan(image.indexOf("buildx build"));
    expect(image).toContain("remote/test/image.sh");
    expect(job(ci, "remote").join("\n")).toContain("test/image.sh");
  });

  it("names each job whose output a job reads: without it the output is empty", () => {
    const names = release.flatMap((l) => /^ {2}([\w-]+):$/.exec(l)?.[1] ?? []);
    const readers = names.slice(names.indexOf("tag-validate")).flatMap((name) => {
      const text = job(release, name).join("\n");
      const needs = /^ {4}needs: (.+)$/m.exec(text)?.[1] ?? "";
      return [...text.matchAll(/needs\.([\w-]+)\.outputs/g)].map((m) => {
        expect(needs.match(/[\w-]+/g), name).toContain(m[1]);
        return name;
      });
    });
    expect(readers).toContain("publish");
  });

  it("builds the image without the right to publish", () => {
    const image = job(release, "image").join("\n");
    expect(image).not.toMatch(/: write|environment:|secrets\.|github\.token|cache: pnpm/);
    expect(image).toContain("      contents: read");
  });

  it("publishes only the image that the image job tested, with no code of the project", () => {
    expect(job(release, "image")).toContain("      sha256: ${{ steps.image.outputs.sha256 }}");
    const lines = job(release, "publish-image");
    expect(lines).toContain("          SHA256: ${{ needs.image.outputs.sha256 }}");
    const text = lines.join("\n");
    expect(text).not.toMatch(/actions\/checkout|pnpm|npm |docker build|buildx/);
    const uses = lines.flatMap((l) => /uses: (.+)$/.exec(l)?.[1] ?? []);
    expect(uses.every((u) => u.startsWith("actions/"))).toBe(true);
    const check = text.indexOf("sha256sum -c -");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(text.indexOf("skopeo login"));
    // the version is the sign that all is done, so it goes after latest
    expect(text.indexOf('$IMAGE:latest"')).toBeLessThan(
      text.lastIndexOf('image.tar "docker://$IMAGE:$version"'),
    );
  });

  it("starts the ARM half of the same image file before a job publishes it", () => {
    const image = job(release, "image").join("\n");
    expect(image).toContain("--override-arch arm64 oci-archive:out/image.tar");
    const arm = job(release, "image-arm64");
    expect(arm).toContain("    needs: image");
    expect(arm).toContain("    runs-on: ubuntu-24.04-arm");
    expect(arm.join("\n")).toContain("remote/test/image.sh");
    expect(arm.join("\n")).not.toMatch(
      /: write|environment:|secrets\.|github\.token|docker.* build/,
    );
  });

  it("scans the image file of the release for both processors, without the right to publish", () => {
    const lines = job(release, "image-scan");
    expect(lines).toContain("    needs: image");
    expect(lines).toContain("          name: image");
    expect(lines).toContain("      contents: read");
    expect(lines).toContain(
      "        run: remote/test/scan.sh oci-archive out/image.tar amd64 arm64",
    );
    expect(lines.join("\n")).not.toMatch(/: write|environment:|secrets\.|github\.token/);
  });

  it("scans the image in the CI of a release, after its build", () => {
    const remote = job(ci, "remote").join("\n");
    const scan = remote.indexOf("test/scan.sh docker-archive");
    const build = remote.indexOf(
      "docker build --quiet -f Dockerfile -t garmin-personal-mcp-remote ..",
    );
    expect(build).toBeGreaterThan(-1);
    expect(scan).toBeGreaterThan(build);
    const when = "        if: matrix.node == 26 && needs.changes.outputs.scan == 'true'";
    expect(job(ci, "remote").filter((l) => l === when)).toHaveLength(2);
    expect(job(ci, "changes")).toContain("      scan: ${{ steps.jobs.outputs.scan }}");
  });

  it("audits the bundled libraries, which the scan cannot see, with the same rule", () => {
    const audit = "        run: pnpm audit --audit-level high --ignore-unfixable";
    expect(job(ci, "remote")).toContain(audit);
    expect(job(release, "image")).toContain(audit);
  });

  it("scans with a pinned scanner", () => {
    expect(scanner).toMatch(/^grype=anchore\/grype:v[\d.]+@sha256:[\da-f]{64}$/m);
  });

  // the real script, with a stand-in for the scanner that fails for the calls in FAIL
  it.skipIf(process.platform === "win32").each([
    ["finds nothing to fix", "none", 0, 4],
    ["finds a flaw with a fix for x64", "amd64 --only-fixed --fail-on high", 1, 4],
    ["finds a flaw with a fix for ARM", "arm64 --only-fixed --fail-on high", 1, 4],
    ["cannot read the image", "amd64", 1, 1],
  ])(
    "gives the right result when the scan %s",
    (_, fail, exit, scans) => {
      const dir = mkdtempSync(join(tmpdir(), "scan-"));
      const image = join(dir, "image.tar");
      writeFileSync(image, "");
      writeFileSync(
        join(dir, "docker"),
        `#!/bin/bash\necho "$*" >> "${dir}/calls"\n[[ "$*" != *"linux/$FAIL" ]]\n`,
        { mode: 0o755 },
      );
      const r = spawnSync("bash", ["-c", scanner, "scan", "oci-archive", image, "amd64", "arm64"], {
        encoding: "utf8",
        env: { PATH: `${dir}:${process.env.PATH}`, FAIL: fail },
      });
      expect(r.status, r.stdout + r.stderr).toBe(exit);
      const calls = readFileSync(join(dir, "calls"), "utf8").trimEnd().split("\n");
      expect(calls).toHaveLength(scans);
      expect(calls.every((c) => c.includes(" oci-archive:/image.tar -q --platform"))).toBe(true);
      expect(calls.every((c) => c.includes("image.tar:/image.tar:ro"))).toBe(true);
      // a real shell: slow on a busy computer
    },
    30_000,
  );

  // the real script of the step, with stand-ins for the registry, GitHub and the checksum
  const both = ["latest", "1.2.3"];
  const older = "v1.2.3\nv1.2.10\nv1.2.2";
  it.skipIf(process.platform === "win32").each([
    ["is there", "", "v1.2.2", 0, []],
    ["is not there", "reading manifest 1.2.3: manifest unknown", "v1.2.2", 0, both],
    ["has no package yet", "name unknown: repository name not known", "v1.2.2", 0, both],
    ["is unknown: no network", "dial tcp: connection refused", "v1.2.2", 1, []],
    ["is unknown: an error of the registry", "status 503 Service Unavailable", "v1.2.2", 1, []],
    ["is unknown: no access", "denied: permission_denied", "v1.2.2", 1, []],
    // a late re-run of an old tag
    ["is older than the last release", "manifest unknown", "v1.2.10", 0, ["1.2.3"]],
    ["is older, and its late release is the newest", "manifest unknown", older, 0, ["1.2.3"]],
    ["has its release already", "manifest unknown", "v1.2.3", 0, both],
    ["cannot be compared: no answer from GitHub", "manifest unknown", "", 1, []],
  ])(
    "pushes the right tags when the version %s",
    (_, error, last, exit, pushes) => {
      const lines = job(release, "publish-image");
      const from = lines.indexOf("          set -euo pipefail");
      const end = lines.findIndex((l, i) => i > from && /^ {6}- /.test(l));
      const script = lines.slice(from, end).map((l) => l.slice(10));
      const dir = mkdtempSync(join(tmpdir(), "push-"));
      const bin = (name: string, text: string) =>
        writeFileSync(join(dir, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
      bin("sha256sum", 'cat >/dev/null; echo "abc  -"');
      bin("gh", '[ "$2" = list ] && [ -n "$LAST" ] && echo "$LAST"');
      bin(
        "skopeo",
        `echo "$*" >> "${dir}/calls"
[ "$1" = login ] && cat >/dev/null
if [[ "$*" == "inspect --raw docker://"* && -n "$ERROR" && ! -e "${dir}/pushed" ]]; then echo "$ERROR" >&2; exit 1; fi
[ "$1" = copy ] && touch "${dir}/pushed"
exit 0`,
      );
      const r = spawnSync("bash", ["-c", script.join("\n")], {
        encoding: "utf8",
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          ERROR: error,
          LAST: last,
          GITHUB_REPOSITORY: "o/r",
          IMAGE: "registry.test/x",
          TAG_NAME: "v1.2.3",
          SHA256: "abc",
          GH_TOKEN: "t",
          GITHUB_ACTOR: "a",
          GITHUB_OUTPUT: join(dir, "output"),
        },
      });
      expect(r.status, r.stdout + r.stderr).toBe(exit);
      const copied = readFileSync(join(dir, "calls"), "utf8").match(/^copy .*$/gm) ?? [];
      expect(copied.map((c) => c.split(":").at(-1))).toEqual(pushes);
      // a real shell: slow on a busy computer
    },
    30_000,
  );

  it("gives the right to push an image to one job", () => {
    expect(release.filter((l) => l.includes("packages: write"))).toHaveLength(1);
    expect(job(release, "publish-image").join("\n")).toContain("packages: write");
  });

  it("runs the same steps in the os job as ci.yml", () => {
    expect(steps(ciOs).length).toBeGreaterThan(5);
    expect(steps(releaseOs)).toEqual(steps(ciOs));
  });

  it("skips no job in a release: only ci.yml selects jobs from the changed files", () => {
    expect(release.join("\n")).not.toContain("needs.changes");
    expect(release.join("\n")).not.toContain("ci-jobs");
  });

  it("runs the os job on the same systems and Node versions as ci.yml", () => {
    const os = "        os: [ubuntu-latest, macos-latest, windows-latest]";
    expect(ciOs).toContain(os);
    expect(releaseOs).toContain(os);
    const node = ciOs.find((l) => /^\s+node: \[/.test(l));
    expect(node).toBeDefined();
    expect(releaseOs).toContain(node);
  });

  it("leaves out only macOS with Node 22 in both os jobs, as GitHub often has no macOS runner for two", () => {
    expect(exclude(ciOs)).toEqual([
      "        exclude:",
      "          - { os: macos-latest, node: 22 }",
    ]);
    expect(exclude(releaseOs)).toEqual(exclude(ciOs));
  });

  it("gives the os job no cache, read-only access, no OIDC and no environment", () => {
    const text = releaseOs.join("\n");
    expect(releaseOs).toContain("          package-manager-cache: false");
    expect(text).not.toContain("cache: pnpm");
    expect(releaseOs).toContain("      contents: read");
    expect(text).not.toContain("id-token");
    expect(text).not.toContain("environment:");
  });

  it("publishes only the tarball that the build job packed", () => {
    expect(job(release, "build")).toContain("      sha256: ${{ steps.pack.outputs.sha256 }}");
    const publish = job(release, "publish");
    expect(publish).toContain("          SHA256: ${{ needs.build.outputs.sha256 }}");
    const check = publish.findIndex((l) => l.includes("sha256sum -c -"));
    const npmPublish = publish.findIndex((l) => l.includes('npm publish "'));
    expect(check).toBeGreaterThan(-1);
    expect(npmPublish).toBeGreaterThan(check);
  });

  it("pins an exact version of node-pty in both workflows", () => {
    for (const os of [ciOs, releaseOs]) {
      const runs = os.filter((l) => /^\s+run:/.test(l) && /node-pty@\d+\.\d+\.\d+( |$)/.test(l));
      expect(runs).toHaveLength(1);
      expect(os.some((l) => l.includes("node-pty@latest"))).toBe(false);
    }
  });

  it("marks a release as Latest only when it creates it", () => {
    const latest = release.filter((l) => l.includes("--latest"));
    expect(latest).toHaveLength(1);
    expect(latest[0]).toContain("gh release create");
  });
});

describe("the CI of a pull request", () => {
  // the scan is a step of the remote job
  it.each(Object.keys(jobsFor([])).filter((name) => name !== "scan"))(
    "runs the %s job when the changed files ask for it",
    (name) => {
      const lines = job(ci, name);
      expect(lines).toContain("    needs: changes");
      expect(lines).toContain(`    if: needs.changes.outputs.${name} == 'true'`);
      expect(job(ci, "changes")).toContain(`      ${name}: \${{ steps.jobs.outputs.${name} }}`);
    },
  );

  it("always runs the check job", () => {
    expect(job(ci, "check").join("\n")).not.toContain("changes");
  });

  it("has the two parents of the merge commit, which the selection compares", () => {
    expect(job(ci, "changes")).toContain("          fetch-depth: 2");
  });
});

describe("the pre-push hook of remote/", () => {
  const prek = readFileSync(new URL("../prek.toml", import.meta.url), "utf8").split(/\r?\n/);
  const start = prek.indexOf('id = "remote"');
  const end = prek.indexOf("", start);
  const hook = prek.slice(start, end === -1 ? undefined : end);
  const value = (key: string) => hook.find((l) => l.startsWith(`${key} = `))?.slice(key.length + 3);
  const files = () => new RegExp(value("files")?.slice(1, -1) ?? "(?!)");

  it("builds the root, then builds, typechecks and tests remote/, before a push", () => {
    expect(start).toBeGreaterThan(-1);
    expect(prek[start - 1]).toBe("[[repos.hooks]]");
    expect(value("name")).toBe('"remote package: build, typecheck, test"');
    expect(value("language")).toBe('"system"');
    expect(value("entry")).toBe(
      "\"sh -c 'pnpm build && cd remote && pnpm build && pnpm typecheck && pnpm test'\"",
    );
    expect(value("pass_filenames")).toBe("false");
    expect(value("stages")).toBe('["pre-push"]');
    // always_run would make `files` useless
    expect(value("always_run")).toBeUndefined();
  });

  it.each([
    "remote/src/app.ts",
    "remote/package.json",
    "src/remote.ts",
    "package.json",
    "pnpm-lock.yaml",
    "prompts/week-review.md",
  ])("runs for %s", (file) => {
    expect(value("files")).toMatch(/^'.*'$/);
    expect(file).toMatch(files());
  });

  it.each([
    "guide/prompts.md",
    "site/index.html",
    "site/src/main.ts",
    "test/remote.test.ts",
    "scripts/prompts/x.mjs",
    "site/package.json",
    "package.json.bak",
    "pnpm-lock.yaml.orig",
    "remote-notes.md",
  ])("does not run for %s", (file) => {
    expect(value("files")).toBeDefined();
    expect(file).not.toMatch(files());
  });
});
