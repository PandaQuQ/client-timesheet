import { h } from "signal-dom";
import { useLocale } from "../locale";
import { useEnv } from "./env";
import { GUIDE_COPY, type RoleGuide } from "./guideCopy";
import { V111_COPY } from "./AccountPage";
import { Back } from "./ui";

function currentGuide(role: string): RoleGuide {
  const locale = useLocale();
  const pack = GUIDE_COPY[locale] ?? GUIDE_COPY["zh-CN"];
  return role === "admin" ? pack.admin : pack.member;
}

/** Single-row entry card placed in Settings / Account. Strictly renders only the caller's role guide. */
export function GuideEntryCard({ href = "#/guide" }: { href?: string } = {}) {
  const env = useEnv();
  return h(
    "a",
    { class: "card guide-entry", href },
    h(
      "div",
      { class: "guide-entry-txt" },
      h("h2", { class: "guide-entry-title" }, () => currentGuide(env.me.user.role).entryTitle),
      h("p", { class: "guide-entry-sub" }, () => currentGuide(env.me.user.role).entrySubtitle),
    ),
    h("span", { class: "guide-chev", "aria-hidden": "true" }, "›"),
  );
}

/** Dedicated role-isolated user/admin guide subpage (#/guide). */
export function GuidePage() {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const backHref = isAdmin ? "#/settings" : "#/account";

  return h(
    "main",
    { class: "shell mid guide-page" },
    Back({ href: backHref, children: () => V111_COPY.back }),
    () => {
      const g = currentGuide(env.me.user.role);
      return h(
        "div",
        { class: "stack" },
        h(
          "div",
          { class: "head" },
          h("h1", g.pageTitle),
          h("p", { class: "lede" }, g.intro),
        ),
        h(
          "div",
          { class: "guide-list" },
          ...g.sections.map((sec, idx) =>
            h(
              "details",
              { class: "card guide-acc", open: idx === 0 },
              h(
                "summary",
                { class: "guide-acc-sum" },
                h("span", { class: "guide-acc-title" }, sec.title),
                h("span", { class: "guide-chev", "aria-hidden": "true" }, "›"),
              ),
              h(
                "ul",
                { class: "guide-steps" },
                ...sec.steps.map((step) => h("li", step)),
              ),
            ),
          ),
        ),
      );
    },
  );
}
