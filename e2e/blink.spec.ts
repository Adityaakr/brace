import { expect, test } from "@playwright/test";

// The Solana Action (Blink) and the embed card, checked without touching
// Phoenix: the intro card, CORS, actions.json and the refusals are all static.

const CORS = {
  "access-control-allow-origin": "*",
  "x-blockchain-ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

test("actions.json maps Brace's Actions and wallet pages, with CORS on", async ({ request }) => {
  const res = await request.get("/actions.json");
  expect(res.status()).toBe(200);
  expect(res.headers()["access-control-allow-origin"]).toBe("*");
  const body = (await res.json()) as { rules: { pathPattern: string; apiPath: string }[] };
  expect(body.rules).toContainEqual({ pathPattern: "/api/actions/**", apiPath: "/api/actions/**" });
  expect(body.rules).toContainEqual({ pathPattern: "/w/*", apiPath: "/api/actions/odds/w/*" });
});

test("the Action answers preflight and serves its intro card", async ({ request }) => {
  const pre = await request.fetch("/api/actions/odds", { method: "OPTIONS" });
  expect(pre.status()).toBe(204);
  expect(pre.headers()).toMatchObject(CORS);
  expect(pre.headers()["access-control-allow-methods"]).toContain("POST");

  const res = await request.get("/api/actions/odds");
  expect(res.status()).toBe(200);
  expect(res.headers()).toMatchObject(CORS);
  expect(res.headers()["x-action-version"]).toBeTruthy();
  const card = (await res.json()) as { type: string; icon: string; title: string; links: { actions: { type: string; href: string }[] } };
  expect(card.type).toBe("action");
  expect(card.title).toMatch(/liq odds/i);
  // Links are absolute, on the origin the server knows itself by (next start says
  // localhost where the runner asked 127.0.0.1; on Vercel it is the public host).
  const icon = new URL(card.icon);
  expect(icon.protocol).toMatch(/^https?:$/);
  expect(icon.pathname).toBe("/api/actions/odds/image");
  expect(card.links.actions).toHaveLength(1);
  expect(card.links.actions[0].type).toBe("post");
  expect(card.links.actions[0].href).toBe(`${icon.origin}/api/actions/odds?do=check`);

  // The icon URL the card gives is the one that must load.
  const png = await request.get(card.icon);
  expect(png.status()).toBe(200);
  expect(png.headers()["content-type"]).toBe("image/png");
});

test("the intro icon is the generic card, cached for a day", async ({ request }) => {
  const icon = await request.get("/api/actions/odds/image");
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toBe("image/png");
  expect(icon.headers()["cache-control"]).toContain("s-maxage=86400");
});

const SIGNER = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";
const OTHER = "CHq7sweZ5nvSsbAi43CaSd55zdoWwbZ77QFiHvTtSnVv";

test("the Action refuses bad input with a spec error, CORS still on", async ({ request }) => {
  const json = { "content-type": "application/json" };
  for (const [res, status] of [
    [await request.get("/api/actions/odds?wallet=not-a-wallet"), 400],
    [await request.get("/api/actions/odds/w/%25"), 400],
    [await request.post("/api/actions/odds?do=check", { data: { account: "nope" } }), 400],
    [await request.post("/api/actions/odds?do=check", { headers: json, data: "null" }), 400],
    [await request.post("/api/actions/odds?do=reduce&key=SOL-0&lev=999", { data: { account: SIGNER } }), 400],
    // No wallet named: a cut link must say whose position it is for.
    [await request.post("/api/actions/odds?do=reduce&key=SOL-0&lev=5", { data: { account: SIGNER } }), 400],
    // Someone else's card: the viewer's own position is never cut from it.
    [await request.post(`/api/actions/odds?do=reduce&key=SOL-0&lev=5&w=${OTHER}`, { data: { account: SIGNER } }), 403],
    [await request.post("/api/actions/odds?do=launch", { data: { account: SIGNER } }), 400],
  ] as const) {
    expect(res.status()).toBe(status);
    expect(res.headers()["access-control-allow-origin"]).toBe("*");
    expect(((await res.json()) as { message: string }).message).toBeTruthy();
  }
});

test("the embed is its own frameable document", async ({ request }) => {
  expect((await request.get("/embed/%25")).status()).toBe(400);
  const res = await request.get("/embed/not-a-wallet");
  expect(res.status()).toBe(400);
  expect(res.headers()["content-type"]).toContain("text/html");
  expect(res.headers()["x-frame-options"]).toBeUndefined();
  expect(res.headers()["content-security-policy"] ?? "").not.toContain("frame-ancestors");
});
