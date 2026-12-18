import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (proxy: string) =>
  readFileSync(new URL(`../compose.${proxy}.yaml`, import.meta.url), "utf8");

/** The lines of a service, without comments: from `  <name>:` up to the next name at that level or above. */
function service(file: string, name: string): string {
  const lines = file.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `service ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((l, i) => i > start && /^ {0,2}\S/.test(l));
  return lines.slice(start, end).join("\n");
}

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
