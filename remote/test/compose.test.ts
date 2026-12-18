import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

const text = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const read = (proxy: string) => text(`compose.${proxy}.yaml`);

/** The lines of a service, without comments: from `  <name>:` up to the next name at that level or above. */
function service(file: string, name: string): string {
  const lines = file.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `service ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
  return lines.slice(start, end).join("\n");
}

describe("the health check", () => {
  const files = ["yaml", "caddy.yaml", "traefik.yaml"].map((name) =>
    service(readFileSync(new URL(`../compose.${name}`, import.meta.url), "utf8"), "garmin"),
  );
  const [first] = files;

  it("is the same in each compose file", () => {
    const part = /^ {4}healthcheck:\n(?: {6}.*\n?)+/m;
    expect(first).toMatch(part);
    for (const file of files) expect(file.match(part)?.[0]).toBe(first.match(part)?.[0]);
  });

  it.each([
    ["passes when the server answers", 200, 0],
    ["fails when the server has an error", 500, 1],
    ["fails when nothing answers", undefined, 1],
  ])("%s", async (_, status, code) => {
    const server = createServer((req, res) => {
      res.writeHead(req.url === "/health" ? (status ?? 500) : 404).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    if (status === undefined) await new Promise((done) => server.close(done));
    const command = first.match(/- CMD\n +- node\n +- -e\n +- "(.*)"/)?.[1] ?? "";
    expect(command).toContain(":8788/health");
    const ended = new Promise((done) => {
      const script = command.replace("8788", String(port));
      spawn(process.execPath, ["-e", script], { stdio: "ignore" }).once("exit", done);
    });
    expect(await ended).toBe(code);
    server.close();
  });
});

describe("the images of other people", () => {
  const pinned = /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;

  // a tag can move to a changed image, and these images can read the login and the health data
  it.each([
    ["Dockerfile", /^FROM (?:--\S+ )?(\S+)/gm, 2],
    ["compose.caddy.yaml", /^ +image: (?!\$\{GARMIN_REMOTE_IMAGE)(\S+)/gm, 1],
    ["compose.traefik.yaml", /^ +image: (?!\$\{GARMIN_REMOTE_IMAGE)(\S+)/gm, 1],
    ["guide/docker.md", /(\S+) tar -/g, 2],
    ["test/image.sh", /(\S+) tar -/g, 2],
  ])("%s names each one by its content", (name, pattern, count) => {
    const images = [...text(name).matchAll(pattern)].map((m) => m[1]);
    expect(images).toHaveLength(count);
    for (const image of images) expect(image).toMatch(pinned);
  });

  it("are the same in the guide and in the test of the copy", () => {
    const image = / (\S+) tar -/;
    expect(text("guide/docker.md").match(image)?.[1]).toBe(text("test/image.sh").match(image)?.[1]);
  });
});

describe("the image of the server", () => {
  const published = text("../.github/workflows/release.yml").match(/^ +IMAGE: (\S+)$/m)?.[1];

  it.each(["compose.yaml", "compose.caddy.yaml", "compose.traefik.yaml"])(
    "%s takes the published image, so that the owner builds nothing",
    (name) => {
      expect(published).toBe("ghcr.io/indaco/garmin-personal-mcp-remote");
      const lines = service(text(name), "garmin").split("\n");
      expect(lines).toContain(`    image: \${GARMIN_REMOTE_IMAGE:-${published}:latest}`);
      expect(lines).not.toContain("    build:");
    },
  );

  it("is the one of this build in the test of the image, not the published one", () => {
    const lines = text("test/image.sh").split("\n");
    expect(lines).toContain("export GARMIN_REMOTE_IMAGE=garmin-personal-mcp-remote");
  });
});

describe("the settings", () => {
  const composeFiles = ["compose.yaml", "compose.caddy.yaml", "compose.traefik.yaml"];
  const example = text(".env.example");
  const names = [...example.matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1]);

  it("are all in .env.example: those of the help, and those that a compose file reads", () => {
    const help = text("src/main.ts").match(/^Environment:$[^`]+/m)?.[0] ?? "";
    const used = [
      ...help.matchAll(/\b(GARMIN_[A-Z_]+|TZ)\b/g),
      ...composeFiles.flatMap((f) => [...text(f).matchAll(/\$\{([A-Z_]+)/g)]),
    ].map((m) => m[1]);
    // the key itself stays out: a file with only the key is safer than a line among the settings
    const wanted = new Set(used.filter((name) => name !== "GARMIN_PERSONAL_API_KEY"));
    expect(names.toSorted()).toEqual([...wanted].toSorted());
  });

  it.each(composeFiles)("%s gives the switch of the call log to the server", (file) => {
    expect(service(text(file), "garmin")).toContain(
      "GARMIN_REMOTE_LOG_CALLS: ${GARMIN_REMOTE_LOG_CALLS:-}",
    );
  });
});

describe("the compose files with a proxy", () => {
  it("run the server in the same way, so that a fix in one file is also in the other", () => {
    expect(service(read("traefik"), "garmin")).toBe(service(read("caddy"), "garmin"));
  });

  it.each(["yaml", "caddy.yaml", "traefik.yaml"])(
    "compose.%s takes the time zone of the owner: the day of the dashboard depends on it",
    (name) => {
      const file = readFileSync(new URL(`../compose.${name}`, import.meta.url), "utf8");
      expect(service(file, "garmin")).toContain("TZ: ${TZ:-UTC}");
    },
  );

  it.each(["caddy", "traefik"])("let only %s reach the server from the internet", (proxy) => {
    const file = read(proxy);
    expect(service(file, "garmin")).not.toContain("ports:");
    expect(service(file, proxy)).toContain('ports: ["80:80", "443:443"]');
  });

  it.each(["caddy", "traefik"])("give %s no rights that it does not need", (proxy) => {
    const lines = service(read(proxy), proxy);
    expect(lines).toContain("read_only: true");
    expect(lines).toContain("cap_drop: [ALL]");
    expect(lines).toContain("no-new-privileges:true");
    // access to the socket is access to the whole machine
    expect(lines).not.toContain("docker.sock");
  });
});
