import type { Metadata } from "next";
import { AlertsForBook } from "./AlertsForBook";

export const metadata: Metadata = {
  title: "Alerts",
  description: "A heads-up before each print when a position's liq odds cross your line: browser push, email or Telegram.",
};

export default function AlertsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Alerts</span>
          <h1>
            A heads-up before the print, <span className="dim">not a post-mortem after it.</span>
          </h1>
          <p>
            Pick how long before each release, and the liq-odds line that matters to you. Brace re-quotes the book and pings you only if a position
            crosses it. Browser push, email or Telegram; no account.
          </p>
        </div>
      </header>
      <AlertsForBook />
    </div>
  );
}
