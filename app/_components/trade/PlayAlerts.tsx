"use client";

import Link from "next/link";
import { nextLeg } from "@/lib/trade/plans";
import { Icon } from "../Icon";
import { usePlans, useWakeClock } from "./usePlans";
import s from "./wallet.module.css";

/**
 * Header badge for armed plays: quiet while steps are scheduled, and a link
 * straight to the ticket the moment one falls due, from any page.
 */
export function PlayAlerts() {
  const plans = usePlans();
  const now = useWakeClock(plans);
  let due: (typeof plans)[number] | null = null;
  let pending = 0;
  for (const p of plans) {
    const n = nextLeg(p, now);
    if (!n) continue;
    pending++;
    if (n.readiness.due && !due) due = p;
  }
  if (!pending) return null;
  const target = due ?? plans.find((p) => nextLeg(p, now)) ?? null;
  if (!target) return null;
  const href = `/w/${encodeURIComponent(target.authority)}/n/${encodeURIComponent(`${target.symbol}-${target.subaccountIndex}`)}?e=${target.eventId}`;
  return (
    <Link
      href={href}
      className={s.alert}
      data-due={due ? "" : undefined}
      aria-label={due ? `A play step is due: ${target.symbol}. Open to sign.` : `${pending} armed play${pending > 1 ? "s" : ""}`}
      prefetch={false}
    >
      <span className={s.alertDot} aria-hidden="true">
        <Icon name={due ? "bell" : "clock"} size={14} />
      </span>
      {due ? "Sign now" : `${pending} armed`}
    </Link>
  );
}
