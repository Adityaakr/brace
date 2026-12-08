import { BRAND_NAME } from "./brand";

/**
 * Brace Markets' one product line: the landing hero's h1, and the lead of every
 * other place that states what Brace is (page title, meta description, the
 * social card, the footer, the sign-in sheet). Change it here, nowhere else;
 * e2e/smoke.spec.ts checks the hero, footer, title and description agree.
 *
 * The hero sets it in two lines with one word struck out: "Stay leveraged." /
 * "~~Survive~~ Hedge all the news." Then the verb and the rest of the line
 * flip through HERO_FLIPS. The struck word and the flips are visual only
 * (hidden from screen readers, who hear HEADLINE); every plain-text place
 * reads HEADLINE.
 */
export const HERO_HEADLINE = {
  first: "Stay leveraged.",
  struck: "Survive",
  word: "Hedge",
  rest: "all the news.",
} as const;

/**
 * The pairs the hero's second line flips through after "~~Survive~~": the verb
 * (violet) and the rest (the gradient ink), about 2.6 s each, then back to the
 * first. The first is the line itself. Each reads as a sentence on its own,
 * and each names something Brace does: hedge on World, protect (shield, floor)
 * and neutralize (the ticket) a position, through the releases on its calendar.
 * Keep the widest pair ("Protect your positions.") the widest: the hero's row
 * breaks in landing.module.css are set from it.
 */
export const HERO_FLIPS: readonly { verb: string; rest: string }[] = [
  { verb: HERO_HEADLINE.word, rest: HERO_HEADLINE.rest },
  { verb: "Protect", rest: "your positions." },
  { verb: "Hedge", rest: "every event." },
  { verb: "Neutralize", rest: "the Fed." },
  { verb: "Hedge", rest: "CPI." },
];

export const HEADLINE = `${HERO_HEADLINE.first} ${HERO_HEADLINE.word} ${HERO_HEADLINE.rest}`;

/** The second line as plain text: "Hedge all the news." */
export const HEADLINE_SECOND = `${HERO_HEADLINE.word} ${HERO_HEADLINE.rest}`;

/** The line under the hero's h1, and the rest of the meta description. */
export const SUBLINE =
  "See your liquidation odds through every Fed, CPI and earnings release, and hedge on World in one tap without closing your position.";

/** The page title: the brand, then the line. */
export const SITE_TITLE = `${BRAND_NAME}: ${HEADLINE}`;

/** Meta description: the line, then the subline under it. */
export const SITE_DESCRIPTION = `${HEADLINE} ${SUBLINE}`;
