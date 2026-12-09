import { describe, expect, it } from "vitest";
import { readCard } from "../src/card/card";
import { STYLES } from "../src/card/styles";

// A hand-edited page file must give "no card" (null), never a blank card or a crash.
// The check is shallow on purpose: the server writes the shape, so v 1 plus the top-level
// types is enough; the contents of the lists are not validated.
const card = () => ({
  v: 1,
  year: 2026,
  totals: {},
  streaks: {},
  sports: [],
  months: [],
  bests: [],
  weekdays: [],
});
const block = (over: Record<string, unknown> = {}, cardOver: Record<string, unknown> = {}) => ({
  card: { ...card(), ...cardOver },
  units: "imperial",
  style: STYLES[0],
  ...over,
});
const without = (key: string) => {
  const c: Record<string, unknown> = card();
  delete c[key];
  return c;
};

describe("readCard", () => {
  it("returns a valid card as is (same object), with its units and style", () => {
    const b = block({ units: "statute_us" });
    const r = readCard(b);
    expect(r?.card).toBe(b.card);
    expect(r?.units).toBe("statute_us");
    expect(r?.style).toBe(STYLES[0]);
  });

  it.each([null, undefined, "card", 7, [], [{ card: card() }]])(
    "gives no card for data that is not an object: %j",
    (data) => {
      expect(readCard(data)).toBeNull();
    },
  );

  it.each([{}, { card: null }, { card: [] }, { card: "x" }, { card: 1 }])(
    "gives no card when data.card is missing or not an object: %j",
    (data) => {
      expect(readCard(data)).toBeNull();
    },
  );

  it.each([
    ["v missing", without("v")],
    ["v 2", { ...card(), v: 2 }],
    ["v as a string", { ...card(), v: "1" }],
    ["year missing", without("year")],
    ["year as a string", { ...card(), year: "2026" }],
    ["totals missing", without("totals")],
    ["totals null", { ...card(), totals: null }],
    ["totals an array", { ...card(), totals: [] }],
    ["streaks missing", without("streaks")],
    ["streaks null", { ...card(), streaks: null }],
    ["streaks an array", { ...card(), streaks: [] }],
  ])("gives no card when %s", (_name, c) => {
    expect(readCard({ card: c })).toBeNull();
  });

  it.each(["sports", "months", "bests", "weekdays"])(
    "gives no card when %s is missing or not an array",
    (key) => {
      expect(readCard({ card: without(key) })).toBeNull();
      expect(readCard({ card: { ...card(), [key]: {} } })).toBeNull();
      expect(readCard({ card: { ...card(), [key]: null } })).toBeNull();
    },
  );

  it("does not look inside the lists (the shallow check is intended)", () => {
    expect(readCard(block({}, { sports: [1, "x", null] }))).not.toBeNull();
  });

  describe("units", () => {
    it.each(["metric", "statute_us", "statute_uk"])("keeps %s", (u) => {
      expect(readCard(block({ units: u }))?.units).toBe(u);
    });
    it.each([["furlongs"], [undefined], [null], [5]])("falls back to metric for %j", (u) => {
      expect(readCard(block({ units: u }))?.units).toBe("metric");
    });
  });

  describe("style", () => {
    it.each(STYLES)("keeps the style %s", (id) => {
      expect(readCard(block({ style: id }))?.style).toBe(id);
    });
    it.each([["nope"], [undefined], [null], [3]])("is undefined for %j", (s) => {
      const r = readCard(block({ style: s }));
      expect(r).not.toBeNull();
      expect(r?.style).toBeUndefined();
    });
  });
});
