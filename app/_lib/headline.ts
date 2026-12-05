import { BRAND_NAME } from "./brand";

/**
 * Brace Markets' one product line: the landing hero's h1, and the lead of every
 * other place that states what Brace is (page title, meta description, the
 * social card, the footer, the sign-in sheet). Change it here, nowhere else;
 * e2e/smoke.spec.ts checks the hero, footer, title and description agree.
 */
export const HEADLINE = "Trade perps with every event priced in.";

/** The page title: the brand, then the line. */
export const SITE_TITLE = `${BRAND_NAME}: ${HEADLINE}`;

/** Meta description: the line, then what is behind it. */
export const SITE_DESCRIPTION = `${HEADLINE} Crypto, stock, FX and commodity perps on Phoenix, with the next event on the chart and its liq odds on the ticket. Free and self-custodial.`;
