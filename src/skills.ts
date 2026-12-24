import { memorySkillFiles, SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { findActivity, load, render } from "./prompts";

/**
 * MCP skills (SEP-2640): coaching rules that a client loads for a question in plain words. The text
 * is the prompt of the same name. It has no date, so its digest is the same on each day of one
 * version and a client does not ask for a new approval.
 */

const TODAY = "Use today's date wherever this text says today.";

const run = (activity: string) =>
  findActivity(activity, "run", "runs", "a type that ends in `running`");

const SKILLS: Record<string, { description: string; values: Record<string, string> }> = {
  "train-today": {
    description:
      "Use when the user asks if they should train hard today, or how recovered or ready they are: the readiness verdict from their Garmin data.",
    values: { today: "today" },
  },
  "week-review": {
    description:
      "Use when the user asks how their last training week went, or to compare it with the weeks before, from their Garmin data.",
    values: { today: "today", week: "lastMonday" },
  },
  "run-review": {
    description:
      "Use when the user asks to review or analyse a run, the latest one or one they name, from their Garmin data.",
    values: {
      today: "today",
      find: [
        "Find the run.",
        "   - When I gave an activity id: The run is the activity with that `activityId`.",
        "   - When I named a day (for example yesterday or Tuesday) and no id: call `listActivities` with `startDate` and `endDate` = that day, and take the run (a type that ends in `running`) of that day. When there is more than one, list them and ask me which one. When there is none, say that there is no run on that day, and stop.",
        `   - When I gave words of its name and no day: ${run("<words of the name that I gave>")}`,
        `   - Else: ${run("")}`,
      ].join("\n"),
    },
  },
};

/** The sentences of the prompts that hold a date, as they read in a skill. */
const DATE_SENTENCES: [RegExp, string][] = [
  [
    /The last whole week starts on Monday `\{\{week\}\}`\./,
    "`lastMonday` is the Monday of the last whole week: 7 days before the Monday of the week that holds today.",
  ],
  [/Today is\s+\{\{today\}\}\./, TODAY],
];

/** The skills, one for each entry of `SKILLS`. `rewrite` changes a text for another server. */
export function coachingSkills(
  rewrite: (text: string) => string = (text) => text,
): Promise<SkillCatalog> {
  const files = Object.entries(SKILLS).map(([name, { description, values }]) => {
    const prompt = DATE_SENTENCES.reduce(
      (text, [sentence, plain]) => text.replace(sentence, plain),
      load(`${name}.md`),
    );
    const frontmatter = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n`;
    return [`${name}/SKILL.md`, frontmatter + rewrite(render(prompt, values))];
  });
  return SkillCatalog.load(memorySkillFiles(Object.fromEntries(files)), { strict: true });
}
