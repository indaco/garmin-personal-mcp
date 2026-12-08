/** The links that share the card video: post pages that take a text. */
import type { Brand } from "./ui-icons";

export interface PostLink {
  brand: Brand;
  name: string;
  /** The brand colour, or null for a black mark, which takes the text colour of the theme. */
  colour: string | null;
  url: string;
}

/**
 * The post page of each site that takes a text in its link. Instagram, TikTok and Facebook have no
 * such page: they are in the system share sheet only. The text is the only data that leaves the page.
 */
export function postLinks(text: string): PostLink[] {
  const t = encodeURIComponent(text);
  return [
    { brand: "whatsapp", name: "WhatsApp", colour: "#25D366", url: `https://wa.me/?text=${t}` },
    { brand: "x", name: "X", colour: null, url: `https://x.com/intent/post?text=${t}` },
    {
      brand: "threads",
      name: "Threads",
      colour: null,
      url: `https://www.threads.com/intent/post?text=${t}`,
    },
    {
      brand: "bluesky",
      name: "Bluesky",
      colour: "#1185FE",
      url: `https://bsky.app/intent/compose?text=${t}`,
    },
  ];
}

/** The file name of the card video. */
export const videoName = (year: number, type: string) =>
  `garmin-year-${year}.${type === "video/webm" ? "webm" : "mp4"}`;
