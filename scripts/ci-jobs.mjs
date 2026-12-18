// Decides which CI jobs a pull request needs, from the places of its changed files. The check job always
// runs, and a push to main runs every job. CI runs it after a checkout of the merge commit.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The places that cannot change the result of a job, not the ones that can: a new folder then runs too
// many jobs, and never too few.
const NO_EFFECT = {
  // the built commands on each system
  os: /^(remote|site|guide|assets|\.changes)\/|^[^/]+\.md$/,
  // the dashboard page, and the website, which shows the README, the guide and .changes/
  page: /^remote\//,
  // it builds on src/, prompts/, scripts/ and the lockfile
  remote: /^(site|guide|assets|test|\.changes)\/|^[^/]+\.md$/,
  // a step of the remote job, for a release and a new base image. A new flaw must not stop other work
  scan: /^(?!\.version$|remote\/Dockerfile$|remote\/test\/scan\.sh$)/,
};

/** For each job, whether one of the files can change its result. Without files, every job runs. */
export const jobsFor = (files) =>
  Object.fromEntries(
    Object.entries(NO_EFFECT).map(([job, noEffect]) => [
      job,
      files.length === 0 || files.some((f) => !noEffect.test(f)),
    ]),
  );

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // --no-renames: a file that moves gives its old place too
  const git = ["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"];
  const files =
    process.env.GITHUB_EVENT_NAME === "pull_request"
      ? execFileSync("git", git, { encoding: "utf8" }).split("\0").filter(Boolean)
      : [];
  const lines = Object.entries(jobsFor(files)).map(([job, run]) => `${job}=${run}\n`);
  process.stdout.write(lines.join(""));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
}
