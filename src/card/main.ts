import { connect, inChat } from "../page/mcp-app";
import { cardEn } from "./i18n/en";
import { h } from "../page/dom";
import { showCard } from "./card";

if (inChat()) {
  // the host sizes the frame to the page: the card cannot take its size from the frame
  document.documentElement.classList.add("chat");
  connect<{ data: unknown; languages?: unknown; settings?: unknown }>(showCard, (reason) => {
    document
      .getElementById("app")!
      .replaceChildren(
        h("main", {}, h("p", { class: "error" }, cardEn["card.failed"], " ", reason)),
      );
  });
} else {
  showCard({
    data: window.GARMIN?.data,
    languages: window.GARMIN?.languages,
    settings: window.GARMIN_SETTINGS,
  });
}
