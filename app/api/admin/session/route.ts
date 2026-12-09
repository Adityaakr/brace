import { issueSession, passwordOk, STATS_COOKIE, STATS_SESSION_S } from "@/lib/stats/auth";
import { clientKey, rateLimiter } from "@/lib/trade/server/validate";

const limit = rateLimiter(10, 60_000);

/**
 * POST /api/admin/session (form: password, next) signs in to /stats/internal;
 * (form: logout=1) signs out. Answers with a 303 back to the dashboard.
 * Ten tries a minute per client.
 */
export async function POST(request: Request) {
  const back = (q: string, cookie?: string) =>
    new Response(null, { status: 303, headers: { location: `/stats/internal${q}`, ...(cookie ? { "set-cookie": cookie } : {}), "cache-control": "no-store" } });
  if (!limit(clientKey(request.headers))) return back("?error=slow");
  const form = await request.formData().catch(() => null);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  if (form?.get("logout")) return back("", `${STATS_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}`);
  if (!passwordOk(form?.get("password"))) return back("?error=1");
  const session = issueSession();
  if (!session) return back("?error=config");
  return back("", `${STATS_COOKIE}=${session}; Path=/; Max-Age=${STATS_SESSION_S}; HttpOnly; SameSite=Strict${secure}`);
}
