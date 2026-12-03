import Link from "next/link";

/** Perps | Prediction markets switch shared by both Markets pages. */
export function MarketsTabs({ active }: { active: "perps" | "predictions" }) {
  return (
    <nav className="seg" aria-label="Market type">
      <Link href="/markets" aria-current={active === "perps" ? "page" : undefined}>
        Phoenix perps
      </Link>
      <Link href="/markets/predictions" aria-current={active === "predictions" ? "page" : undefined}>
        Prediction markets
      </Link>
    </nav>
  );
}
