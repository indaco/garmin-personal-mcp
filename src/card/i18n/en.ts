import cardEn from "./locales/en.json";

/**
 * The year card's own texts in English: the source of their keys. The dashboard page does not hold
 * them; the card page holds them next to the page texts it uses.
 */
export { cardEn };
export type CardKey = keyof typeof cardEn;
export type CardCatalogue = Record<CardKey, string>;
