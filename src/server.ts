import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { version } from "../package.json";
import { GarminApiClient } from "./api-client";
import type { Config } from "./config";
import { GarminDashboard, registerDashboard } from "./dashboard";
import { DashboardWriter, registerDashboardWriter } from "./dashboard-page";
import { registerPrompts } from "./prompts";
import { AutoRefresh, registerSchedule } from "./schedule";
import { GarminTools, registerTools } from "./tools";
import { registerYearCard, YearCards } from "./year-card";
import { pageYear, registerYearReview } from "./year-review";

/** The page template; the build writes it next to dist/index.js. */
const template = () => readFile(new URL("./dashboard.html", import.meta.url), "utf8");
/** The year card page; the build writes it next to dist/index.js. */
const cardTemplate = () => readFile(new URL("./year-card.html", import.meta.url), "utf8");

/** The tools, the dashboard data and the page writer, wired to one API client. `insideOnly`: pages in the data dir only. */
export function createParts(config: Config, insideOnly = false, perMinute?: number) {
  const api = new GarminApiClient(config, undefined, perMinute);
  const tools = new GarminTools(api, config.dataDir);
  const dashboard = new GarminDashboard(tools, api, config.dataDir);
  const auto = new AutoRefresh(config);
  const writer = new DashboardWriter(
    (weeks, workouts, recoveryHistory) =>
      dashboard.getDashboardData(weeks, workouts, recoveryHistory),
    config.dataDir,
    template,
    auto,
    (settings) => pageYear(dashboard, settings),
    insideOnly,
  );
  const cards = new YearCards(dashboard, writer, config.dataDir, cardTemplate);
  return { api, tools, dashboard, writer, auto, cards };
}

/** The garmin-personal MCP server with its tools and prompts, and with the skills of `skills`. */
export function createServer(config: Config, skills?: SkillCatalog): McpServer {
  const server = new McpServer({ name: "garmin-personal", version });
  registerAll(server, createParts(config));
  skills?.attach(server);
  return server;
}

/** Registers every tool and prompt on `server`. */
export function registerAll(server: McpServer, parts: ReturnType<typeof createParts>): void {
  const { tools, dashboard, writer, auto, cards } = parts;
  registerTools(server, tools);
  registerDashboard(server, dashboard);
  registerDashboardWriter(server, writer);
  registerYearReview(server, dashboard, writer);
  registerYearCard(server, cards, cardTemplate);
  registerSchedule(server, auto);
  registerPrompts(server, () => dashboard.load());
}
