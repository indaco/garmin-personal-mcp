import { describe, expect, it } from "vitest";
import { colourToken, iconPath } from "../../src/page/icons";

describe("colourToken", () => {
  it.each([
    ["running", "running"],
    ["racket", "racket"],
    // a family with its own token
    ["alpineSkiing", "snow"],
    ["soccer", "ball"],
    ["jumpRope", "hiit"],
    // a family that shares the token of a related sport
    ["boxing", "hiit"],
    ["dance", "hiit"],
    ["golf", "ball"],
    ["rowing", "swimming"],
    ["skyDiving", "cycling"],
    // a family that names a board
    ["fitnessEquipment", "strengthTraining"],
    ["eBiking", "cycling"],
    ["tennis", "racket"],
    // a family without a colour, an unknown sport, a name of an Object property
    ["archery", "generic"],
    ["meditation", "generic"],
    ["driving", "generic"],
    ["yoga", "generic"],
    ["generic", "generic"],
    ["constructor", "generic"],
    ["__proto__", "generic"],
    ["", "generic"],
    // keys are case-sensitive, as groupOf and the SDK give them
    ["Running", "generic"],
  ])("gives %s the token %s", (sport, token) => {
    expect(colourToken(sport)).toBe(token);
  });
});

describe("iconPath", () => {
  const generic = iconPath("generic");

  it("gives a sport its own icon", () => {
    expect(iconPath("running")).toMatch(/^M/);
    expect(iconPath("running")).not.toBe(generic);
  });

  it.each([
    ["tennis", "racket"],
    ["boxing", "fight"],
    ["soccer", "ball"],
    ["alpineSkiing", "snow"],
    ["rowing", "water"],
    ["discGolf", "golf"],
  ])("gives %s the icon of its family %s", (sport, family) => {
    expect(iconPath(sport)).toBe(iconPath(family));
    expect(iconPath(sport)).not.toBe(generic);
  });

  it.each(["unknownSport", "constructor", "__proto__", "toString", "", "Running"])(
    "gives %j the generic icon, not an Object property",
    (name) => {
      expect(iconPath(name)).toBe(generic);
    },
  );
});
