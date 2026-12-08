import { describe, expect, it } from "vitest";
import type { StreamEvent } from "@/lib/ai/types";
import { LIMITS } from "@/lib/ai/validate";
import { applyEvent, archive, endAnswer, historyFor, MAX_CHATS, parseSaved, REFUSED, titleOf, type Msg } from "./chat";

const answer = (over: Partial<Msg> = {}): Msg => ({ id: "a", role: "assistant", text: "", status: "streaming", at: 1, ...over });
const run = (events: StreamEvent[], m: Msg = answer()) => events.reduce(applyEvent, m);

describe("applyEvent", () => {
  it("builds an answer from its stream: steps open and close, then text, cards, sources and follow-ups", () => {
    const m = run([
      { t: "meta", id: "x", model: "m" },
      { t: "step", id: "s1", tool: "get_event", label: "Opening the event", past: "Opened the event", detail: "fed-2026-12-09" },
      { t: "step", id: "s2", tool: "get_market", label: "Reading the market", past: "Read the market", detail: "SOL" },
      { t: "step_done", id: "s2", ms: 40, ok: true, summary: "mark 66.81" },
      { t: "step_done", id: "s1", ms: 120, ok: true, detail: "Fed decision", summary: "moves 115 markets" },
      { t: "text", d: "The Fed " },
      { t: "text", d: "is Wednesday." },
      { t: "cards", cards: [{ kind: "event", id: "fed", href: "/e/fed", title: "Fed", at: "", timeKnown: true, impact: "high", category: "rates" }, { kind: "bogus" } as never] },
      { t: "sources", sources: ["Federal Reserve", "phoenix"], refs: [{ name: "Federal Reserve", url: "https://www.federalreserve.gov" }, { name: "phoenix" }] },
      { t: "next", questions: ["a", "b", "c", "d", "e"] },
      { t: "done", stop: "end" },
    ]);
    expect(m.steps).toEqual([
      { id: "s1", tool: "get_event", label: "Opening the event", past: "Opened the event", detail: "Fed decision", status: "done", ms: 120, summary: "moves 115 markets" },
      { id: "s2", tool: "get_market", label: "Reading the market", past: "Read the market", detail: "SOL", status: "done", ms: 40, summary: "mark 66.81" },
    ]);
    expect(m.text).toBe("The Fed is Wednesday.");
    expect(m.cards!.map((c) => c.kind)).toEqual(["event"]);
    expect(m.sources).toEqual([{ name: "Federal Reserve", url: "https://www.federalreserve.gov" }, { name: "phoenix" }]);
    expect(m.next).toEqual(["a", "b", "c", "d"]);
    expect(m.status).toBe("done");
  });

  it("reads sources without links from servers that send only names, and ignores a repeated step", () => {
    const m = run([
      { t: "step", id: "s1", tool: "list_events", label: "L", past: "P" },
      { t: "step", id: "s1", tool: "list_events", label: "L", past: "P" },
      { t: "step_done", id: "s1", ms: 3, ok: false, summary: "the source did not answer" },
      { t: "sources", sources: ["polymarket"] },
    ]);
    expect(m.steps).toHaveLength(1);
    expect(m.steps![0]!.status).toBe("error");
    expect(m.sources).toEqual([{ name: "polymarket" }]);
  });

  it("replaces a declined answer with one plain sentence and drops what it carried", () => {
    const m = run([
      { t: "text", d: "The SOL mar" },
      { t: "sources", sources: ["phoenix"] },
      { t: "done", stop: "refusal" },
    ]);
    expect(m).toMatchObject({ text: REFUSED, status: "done", stop: "refusal" });
    expect(m.sources).toBeUndefined();
    expect(applyEvent(answer(), { t: "error", code: "busy", message: "Too slow." })).toMatchObject({ status: "error", error: "Too slow." });
  });

  it("closes reads still running when an answer stops or breaks", () => {
    const m = run([{ t: "step", id: "s1", tool: "get_event", label: "L", past: "P" }]);
    expect(endAnswer(m, "stopped").steps![0]).toMatchObject({ status: "error", summary: "stopped" });
    expect(endAnswer(m, "error", "cut off")).toMatchObject({ status: "error", error: "cut off", steps: [{ status: "error", summary: "did not finish" }] });
  });
});

describe("historyFor", () => {
  it("sends questions and finished answers only, newest first within the budget", () => {
    const msgs: Msg[] = [
      { id: "1", role: "user", text: "q1" },
      answer({ id: "2", text: "a1", status: "done" }),
      { id: "3", role: "user", text: "q2" },
      answer({ id: "4", text: "half", status: "error" }),
      { id: "5", role: "user", text: "q3" },
    ];
    expect(historyFor(msgs)).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "q2" },
      { role: "user", content: "q3" },
    ]);
    const long = Array.from({ length: 80 }, (_, i): Msg => (i % 2 ? answer({ id: `a${i}`, text: "x".repeat(LIMITS.turnChars + 10), status: "done" }) : { id: `u${i}`, role: "user", text: `q${i}` }));
    const h = historyFor(long);
    expect(h.length).toBeLessThanOrEqual(LIMITS.turns);
    expect(h.reduce((n, t) => n + t.content.length, 0)).toBeLessThanOrEqual(LIMITS.totalChars);
    expect(h.at(-1)!.content.length).toBeLessThanOrEqual(LIMITS.turnChars);
  });
});

describe("chats", () => {
  it("archives a chat with a question at the front, newest first, capped", () => {
    const q = (id: string, at: number): Msg[] => [{ id, role: "user", text: `  Question\n${id}  `, at }];
    let chats = archive([], [], 5);
    expect(chats).toEqual([]);
    for (let i = 0; i < MAX_CHATS + 2; i++) chats = archive(chats, q(`c${i}`, 100 + i), 999, `id${i}`);
    expect(chats).toHaveLength(MAX_CHATS);
    expect(chats[0]).toMatchObject({ id: `id${MAX_CHATS + 1}`, title: `Question c${MAX_CHATS + 1}`, at: 100 + MAX_CHATS + 1 });
    expect(titleOf([{ id: "x", role: "user", text: "y".repeat(120) }])).toHaveLength(80);
  });

  it("reads the stored shape, converts the first version's chat, and survives junk", () => {
    const v1 = JSON.stringify([
      { id: "u", role: "user", text: "When is CPI?" },
      { id: "a", role: "assistant", text: "Thursday.", status: "done", tools: [{ name: "list_events", label: "Reading the event calendar" }], sources: ["bls", "phoenix"] },
      { role: "system", text: "x" },
    ]);
    const old = parseSaved(null, v1);
    expect(old.chats).toEqual([]);
    expect(old.msgs).toHaveLength(2);
    expect(old.msgs[1]).toMatchObject({ steps: [{ tool: "list_events", label: "Reading the event calendar", status: "done" }], sources: [{ name: "bls" }, { name: "phoenix" }] });
    expect(old.msgs[1]).not.toHaveProperty("tools");

    const v2 = JSON.stringify({
      msgs: [{ id: "u", role: "user", text: "q" }, { id: "a", role: "assistant", text: "half", status: "streaming", steps: [{ id: "s", tool: "t", label: "L", past: "P", status: "run" }] }],
      chats: [{ id: "c", title: "Earlier", at: 5, msgs: [{ id: "u2", role: "user", text: "q2" }] }, { id: "bad" }, { id: "empty", title: "", at: 1, msgs: [] }],
    });
    const now = parseSaved(v2, v1);
    expect(now.msgs[1]).toMatchObject({ status: "error", error: "The answer was cut off. Try again.", steps: [{ status: "error" }] });
    expect(now.chats.map((c) => c.id)).toEqual(["c"]);
    expect(parseSaved("{not json", null)).toEqual({ msgs: [], chats: [] });
    expect(parseSaved(null, null)).toEqual({ msgs: [], chats: [] });
  });
});
