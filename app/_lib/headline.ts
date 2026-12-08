import { BRAND_NAME } from "./brand";

/**
 * Brace Markets' one product line: the landing hero's h1, and the lead of every
 * other place that states what Brace is (page title, meta description, the
 * social card, the footer, the sign-in sheet). Change it here, nowhere else;
 * e2e/smoke.spec.ts checks the hero, footer, title and description agree.
 */
export const HEADLINE_LINES = ["Stay leveraged.", "Hedge the news."] as const;
export const HEADLINE = HEADLINE_LINES.join(" ");

/** The line under the hero's h1, and the rest of the meta description. */
export const SUBLINE =
  "See your liquidation odds through every Fed, CPI and earnings release, and hedge on World in one tap without closing your position.";

/** The page title: the brand, then the line. */
export const SITE_TITLE = `${BRAND_NAME}: ${HEADLINE}`;

/** Meta description: the line, then the subline under it. */
export const SITE_DESCRIPTION = `${HEADLINE} ${SUBLINE}`;
