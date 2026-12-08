import type { CardCatalogue } from "./en";
import de from "./locales/de.json";
import es from "./locales/es.json";
import fr from "./locales/fr.json";
import it from "./locales/it.json";
import pt from "./locales/pt.json";

/**
 * The card texts of the built-in languages besides English. The card script does not hold them: the
 * server writes them into the card's languages block, next to the page texts of each language.
 */
export const CARD_BUILT_IN: Record<string, CardCatalogue> = { it, de, fr, es, pt };
