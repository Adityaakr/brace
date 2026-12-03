"use client";

import { useSyncExternalStore } from "react";
import { loadPlans, savePlans, type Plan } from "@/lib/trade/plans";

/*
 * Armed plays as a shared external store over localStorage, synced across
 * tabs by the `storage` event, so the ticket that arms a play and the banner
 * that later prompts for its restore always agree.
 */
const listeners = new Set<() => void>();
let plans: Plan[] | null = null;
const EMPTY: Plan[] = [];

function all(): Plan[] {
  return (plans ??= loadPlans());
}

function emit() {
  for (const l of listeners) l();
}

function onStorage(e: StorageEvent) {
  if (e.key === "brace.plans.v1") {
    plans = loadPlans();
    emit();
  }
}

function subscribe(l: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function usePlans(): Plan[] {
  return useSyncExternalStore(subscribe, all, () => EMPTY);
}

export function upsertPlan(p: Plan) {
  const cur = all();
  const i = cur.findIndex((x) => x.id === p.id);
  plans = i >= 0 ? cur.map((x) => (x.id === p.id ? p : x)) : [...cur, p];
  savePlans(plans);
  emit();
}

export function removePlan(id: string) {
  plans = all().filter((p) => p.id !== id);
  savePlans(plans);
  emit();
}

export function getPlan(id: string): Plan | undefined {
  return all().find((p) => p.id === id);
}
