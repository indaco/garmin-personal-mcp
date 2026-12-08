import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARD_BUILT_IN } from "../src/card/i18n/built-in";
import { cardEn } from "../src/card/i18n/en";
import { languageTexts, translatorOf } from "../src/page/i18n";
import { BUILT_IN } from "../src/page/i18n/built-in";
import { en } from "../src/page/i18n/en";

const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).toSorted();
const ALL = { en: cardEn, ...CARD_BUILT_IN };

describe("card texts", () => {
  it("keeps the card's texts out of the dashboard catalogue, which every page holds", () => {
    expect(Object.keys(en).filter((k) => k.startsWith("card."))).toEqual([]);
    expect(Object.keys(cardEn).filter((k) => !k.startsWith("card."))).toEqual([]);
  });

  it("has the card texts in each built-in language of the page", () => {
    expect(Object.keys(CARD_BUILT_IN).toSorted()).toEqual(Object.keys(BUILT_IN).toSorted());
  });

  it.each(Object.entries(ALL))("%s has exactly the card keys, none empty", (_, catalogue) => {
    expect(Object.keys(catalogue).toSorted()).toEqual(Object.keys(cardEn).toSorted());
    expect(Object.values(catalogue).filter((v) => v.trim() === "")).toEqual([]);
  });

  it.each(Object.entries(CARD_BUILT_IN))(
    "%s keeps every {placeholder} and translates the texts",
    (_, catalogue) => {
      for (const [key, text] of Object.entries(cardEn)) {
        const own = catalogue[key as keyof typeof cardEn];
        expect([key, names(own)]).toEqual([key, names(text)]);
      }
      expect(catalogue["card.yourYear"]).not.toBe(cardEn["card.yourYear"]);
    },
  );

  it("uses each card text in the card code", () => {
    const files = execFileSync(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "src/card"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter((f) => /\.(ts|html|css)$/.test(f));
    const code = files.map((f) => readFileSync(f, "utf8")).join("\n");
    // keys built at run time: `card.tod.${...}`
    const prefixes = [...code.matchAll(/`([A-Za-z]\w*(?:\.\w+)*\.)\$\{/g)].map((m) => m[1]);
    const unused = Object.keys(cardEn).filter(
      (k) =>
        !['"', "'", "`"].some((q) => code.includes(q + k + q)) &&
        !prefixes.some((p) => k.startsWith(p)),
    );
    expect(unused).toEqual([]);
  });
});

describe("languageTexts", () => {
  it("keeps the string texts of the keys of its base, by good language codes", () => {
    expect(
      languageTexts(
        {
          it: { "card.hours": "ore", "card.sessions": 5, title: "Titolo" },
          German: { "card.hours": "x" },
          fr: null,
          es: "x",
          "pt-BR": { "card.hours": "horas" },
        },
        cardEn,
      ),
    ).toEqual([
      ["it", { "card.hours": "ore" }],
      ["pt-BR", { "card.hours": "horas" }],
    ]);
  });

  it.each([null, undefined, "it", 5])("gives nothing for a block %j", (block) => {
    expect(languageTexts(block, cardEn)).toEqual([]);
  });
});

describe("translatorOf", () => {
  it("takes a text of the language, else the English one, and fills its placeholders", () => {
    const t = translatorOf("it", { "card.hours": "ore" }, cardEn);
    expect(t("card.hours")).toBe("ore");
    expect(t("card.sessions")).toBe(cardEn["card.sessions"]);
    expect(t("card.slide", { n: 2, total: 8 })).toBe("Slide 2 of 8");
  });
});
