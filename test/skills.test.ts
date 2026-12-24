import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/v4";
import { registerPrompts } from "../src/prompts";
import { createServer } from "../src/server";
import { coachingSkills } from "../src/skills";

const NAMES = ["train-today", "week-review", "run-review"];

afterEach(() => vi.useRealTimers());

async function connected(register: (server: McpServer) => void): Promise<Client> {
  const server = new McpServer({ name: "t", version: "1" });
  register(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(a);
  return client;
}

/** The SKILL.md of each skill, by name. */
async function texts(rewrite?: (text: string) => string): Promise<Record<string, string>> {
  const skills = await coachingSkills(rewrite);
  const client = await connected((server) => skills.attach(server));
  const read = async (name: string) => {
    const { contents } = await client.readResource({ uri: `skill://${name}/SKILL.md` });
    return [name, (contents[0] as { text: string }).text] as const;
  };
  return Object.fromEntries(await Promise.all(NAMES.map(read)));
}

const flat = (text: string) => text.replace(/\s+/g, " ");
/** The SKILL.md without its frontmatter. */
const body = (text: string) => text.slice(text.indexOf("\n---\n", 4) + 5);

async function digests(day: string) {
  vi.useFakeTimers({ now: new Date(`${day}T12:00:00`), toFake: ["Date"] });
  return (await coachingSkills()).entries.map((s) => s.resources);
}

describe("coachingSkills", () => {
  it("lists the three skills with a description that says when to use each", async () => {
    const { entries } = await coachingSkills();
    expect(entries.map((s) => s.frontmatter.name).toSorted()).toEqual(NAMES.toSorted());
    for (const { frontmatter } of entries)
      expect(frontmatter.description).toMatch(/^Use when the user asks /);
  });

  it("starts each SKILL.md with its frontmatter and leaves no marker and no date", async () => {
    for (const [name, text] of Object.entries(await texts())) {
      expect(text.startsWith(`---\nname: ${name}\ndescription: "Use when `)).toBe(true);
      expect(text).not.toContain("{{");
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  it("has the same digest on two different days", async () => {
    expect(await digests("2026-12-21")).toEqual(await digests("2027-03-02"));
  });

  it("takes the train-today text from the prompt, without its date", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-21T12:00:00"), toFake: ["Date"] });
    const client = await connected((server) => registerPrompts(server, async () => undefined));
    const { messages } = await client.getPrompt({ name: "train-today" });
    const prompt = (messages[0].content as { text: string }).text;
    expect(body((await texts())["train-today"])).toBe(
      prompt
        .replace("Today is 2026-12-21.", "Use today's date wherever this text says today.")
        .replaceAll("2026-12-21", "today"),
    );
  });

  it("tells the assistant to work out the Monday of the last whole week", async () => {
    const text = flat((await texts())["week-review"]);
    expect(text).toContain(
      "Use today's date wherever this text says today. `lastMonday` is the Monday of the last whole week: 7 days before the Monday of the week that holds today.",
    );
    expect(text).toContain("a table with the week of `lastMonday`");
  });

  it("says in each skill to use today's date", async () => {
    for (const text of Object.values(await texts()))
      expect(flat(text)).toContain("Use today's date wherever this text says today.");
  });

  it("finds a run that the user names by its day, not the latest one", async () => {
    const text = flat((await texts())["run-review"]);
    expect(text).toContain(
      "When I named a day (for example yesterday or Tuesday) and no id: call `listActivities` with `startDate` and `endDate` = that day",
    );
    expect(text).toContain("say that there is no run on that day, and stop.");
  });

  it("covers a run by id, by name and the latest one in run-review", async () => {
    const text = flat((await texts())["run-review"]);
    expect(text).toContain("The run is the activity with that `activityId`.");
    expect(text).toContain(
      'Call `listActivities` with `names` = ["<words of the name that I gave>"]',
    );
    expect(text).toContain("Call `listActivities` and take the most recent run");
  });

  it("changes the text, not the frontmatter, with the rewrite", async () => {
    const all = await texts((text) => text.replaceAll("run", "RUN"));
    expect(all["run-review"]).toContain("name: run-review");
    expect(body(all["run-review"])).not.toContain("run");
    expect(body(all["run-review"])).toContain("RUN");
  });
});

describe("the local server", () => {
  const config = { baseUrl: "https://api.test", apiKeyFile: "/none", dataDir: "/none" };

  it("declares the extension, lists the three skills and reads each SKILL.md", async () => {
    const skills = await coachingSkills();
    const server = createServer(config, skills);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(a);

    expect(client.getServerCapabilities()?.extensions).toHaveProperty([
      "io.modelcontextprotocol/skills",
    ]);
    const list = await client.request(
      { method: "skills/list", params: {} },
      z.looseObject({ skills: z.array(z.looseObject({ uri: z.string() })) }),
    );
    expect(list.skills.map((s) => s.uri).toSorted()).toEqual(
      NAMES.map((n) => `skill://${n}/SKILL.md`).toSorted(),
    );
    for (const { uri } of list.skills) {
      const { contents } = await client.readResource({ uri });
      expect((contents[0] as { text: string }).text).toContain("garmin-personal");
    }
    // a client on the 2025 protocol keeps all tools and prompts
    expect(client.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect((await client.listTools()).tools.length).toBeGreaterThan(10);
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toContain("train-today");
  });

  it("declares no extension without skills", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(config).connect(b);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(a);
    expect(client.getServerCapabilities()?.extensions).toBeUndefined();
    await expect(client.readResource({ uri: "skill://train-today/SKILL.md" })).rejects.toThrow();
  });
});
