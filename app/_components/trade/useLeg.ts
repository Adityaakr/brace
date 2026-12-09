"use client";

import { useCallback, useRef, useState } from "react";
import { LegError, buildLeg, signAndRelay } from "@/lib/trade/client";
import { track } from "@/lib/stats/client";
import type { BuildRequest, BuildResult, TxStatus } from "@/lib/trade/types";

/** A leg that went through: confirmed by Brace, or sent by a sign-and-send wallet. */
export type DoneStatus = Extract<TxStatus, { state: "confirmed" | "sent" }>;

export type LegState =
  | { phase: "idle" }
  | { phase: "building"; req: BuildRequest }
  | { phase: "review"; req: BuildRequest; build: BuildResult; builtAt: number }
  | { phase: "signing"; req: BuildRequest; build: BuildResult }
  | { phase: "done"; req: BuildRequest; build: BuildResult; status: DoneStatus }
  | { phase: "error"; req: BuildRequest | null; build: BuildResult | null; message: string; stage: LegError["stage"]; code?: LegError["code"] };

/** Built transactions carry a blockhash; past this age we rebuild before signing. */
const STALE_MS = 45_000;

/**
 * One leg's lifecycle: build + simulate → review → sign in wallet → relay →
 * confirmed. Simulation failures stop at review with the reason; nothing can
 * be signed until a simulation passes.
 */
export function useLeg(onDone?: (req: BuildRequest, build: BuildResult, status: DoneStatus) => void) {
  const [state, setState] = useState<LegState>({ phase: "idle" });
  const seq = useRef(0);

  const review = useCallback(async (req: BuildRequest) => {
    const my = ++seq.current;
    setState({ phase: "building", req });
    track("ticket_open", { action: req.action, ...("symbol" in req ? { market: req.symbol } : {}), ...(req.play ? { play: req.play } : {}) }, req.authority);
    try {
      const build = await buildLeg(req);
      if (my !== seq.current) return;
      setState({ phase: "review", req, build, builtAt: Date.now() });
    } catch (e) {
      if (my !== seq.current) return;
      setState({
        phase: "error",
        req,
        build: null,
        message: e instanceof Error ? e.message : String(e),
        stage: e instanceof LegError ? e.stage : "build",
      });
    }
  }, []);

  const sign = useCallback(async () => {
    if (state.phase !== "review") return;
    let { build } = state;
    const { req } = state;
    const my = ++seq.current;
    try {
      if (Date.now() - state.builtAt > STALE_MS) {
        setState({ phase: "building", req });
        build = await buildLeg(req);
        if (my !== seq.current) return;
        if (!build.simulation.ok) {
          setState({ phase: "review", req, build, builtAt: Date.now() });
          return;
        }
      }
      setState({ phase: "signing", req, build });
      const status = await signAndRelay(build, "authority" in req ? req.authority : null);
      if (my !== seq.current) return;
      if (status.state === "failed") {
        setState({ phase: "error", req, build, message: status.error, stage: "send" });
        return;
      }
      if (status.state === "expired") {
        setState({
          phase: "error",
          req,
          build,
          message: "The network did not confirm it in time and the transaction expired. Nothing changed; review again to retry.",
          stage: "send",
        });
        return;
      }
      setState({ phase: "done", req, build, status });
      onDone?.(req, build, status);
    } catch (e) {
      if (my !== seq.current) return;
      setState({
        phase: "error",
        req,
        build,
        message: e instanceof Error ? e.message : String(e),
        stage: e instanceof LegError ? e.stage : "sign",
        code: e instanceof LegError ? e.code : undefined,
      });
    }
  }, [state, onDone]);

  const reset = useCallback(() => {
    seq.current++;
    setState({ phase: "idle" });
  }, []);

  return { state, review, sign, reset };
}
