"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TABS, type HedgeTab } from "../methods";
import s from "../../_components/shell/shell.module.css";

/** The query a tab switch keeps: the position and the release, not the other tab's method. */
const KEEP = ["sym", "side", "lev", "margin", "pos", "a", "e"] as const;

/** Hedge | Neutralize, as the section's pill row. Switching tabs keeps the position and release being priced. */
export function HedgeTabs({ tab }: { tab: HedgeTab }) {
  const sp = useSearchParams();
  const q = new URLSearchParams();
  for (const k of KEEP) {
    const v = sp.get(k);
    if (v) q.set(k, v);
  }
  const qs = q.toString();
  return <TabsRow tab={tab} suffix={qs ? `?${qs}` : ""} />;
}

export function TabsRow({ tab, suffix = "" }: { tab: HedgeTab; suffix?: string }) {
  return (
    <nav className={`tabs-line ${s.subTabs}`} aria-label="Hedge and neutralize views">
      {TABS.map((t) => (
        <Link key={t.id} href={`${t.href}${suffix}`} aria-current={t.id === tab ? "page" : undefined} scroll={false}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
