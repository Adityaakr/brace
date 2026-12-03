"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { loadPlans, nextWake, savePlans, type Plan } from "@/lib/trade/plans";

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

/**
 * The current time, re-read exactly when the next armed leg falls due and when
 * the tab becomes visible again: no polling loop while nothing is due.
 */
export function useWakeClock(plans: Plan[]): number {
  // 0 during prerender and hydration (no plans exist there); real time after mount.
  const [now, setNow] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
  }, []);
  useEffect(() => {
    if (now === 0) return;
    const wake = nextWake(plans, Date.now());
    if (wake === null) return;
    const id = setTimeout(() => setNow(Date.now()), Math.max(250, Math.min(wake - Date.now() + 50, 2 ** 31 - 1)));
    return () => clearTimeout(id);
  }, [plans, now]);
  useEffect(() => {
    const onVis = () => document.visibilityState === "visible" && setNow(Date.now());
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  return now;
}
