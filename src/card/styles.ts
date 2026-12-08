/** The styles of the card, in menu order; the CSS keys on `data-style`. */
export const STYLES = [
  "classic",
  "poster",
  "track",
  "mono",
  "topo",
  "scoreboard",
  "bauhaus",
  "watch",
] as const;
export type StyleId = (typeof STYLES)[number];
