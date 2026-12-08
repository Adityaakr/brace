import Link from "next/link";
import { SignInButton } from "../../_components/auth/SignInButton";
import { band, fmtDayEt, fmtLev, fmtLiqMove, fmtPrice, fmtProb, fmtUsd, shortAddr } from "../../_lib/format";
import type { StudioData, YourRow } from "../data";
import type { HedgeTab } from "../methods";
import h from "../hedge.module.css";

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * "Your positions": the connected (or linked) book's open Phoenix positions,
 * read live from Phoenix on this request, each priced through its own next
 * release by the same engine as the calculator, with Hedge and Neutralize
 * one tap away. The calculator below prices the selected one for real: the
 * World buy and the Neutralize ticket sign in the wallet that owns it. With
 * no book, no positions, or no answer from Phoenix, it says which.
 */
export function YourPositions({ data, tab, children }: { data: StudioData; tab: HedgeTab; children?: React.ReactNode }) {
  const { mine, yours, sample, seed } = data;
  const link = mine?.from === "link" ? `&a=${encodeURIComponent(mine.address)}` : "";
  const href = (t: HedgeTab, row: YourRow) => `${t === "hedge" ? "/hedge" : "/hedge/neutralize"}?pos=${encodeURIComponent(row.key)}${link}#calculator`;
  return (
    <section id="yours" className={h.yours} aria-labelledby="yours-h" data-testid="your-positions">
      <div className={h.sectionHead}>
        <div>
          <span className="eyebrow">Live · read from Phoenix</span>
          <h2 id="yours-h" className="h2">
            Your positions
          </h2>
        </div>
        <span className="small muted">
          {mine ? (
            <>
              {mine.from === "link" ? "Linked book" : "Your book"} <span className="num">{shortAddr(mine.address)}</span>
              {" · "}
              <Link className="link" href={`/w/${encodeURIComponent(mine.address)}`} prefetch={false}>
                Open it
              </Link>
            </>
          ) : (
            "Real positions, real quotes, signed in your own wallet"
          )}
        </span>
      </div>

      {!mine ? (
        <div className={`card ${h.yoursEmpty}`} data-state="no-book">
          <div>
            <strong>Connect a wallet to hedge your real positions.</strong>
            <p className="small muted">
              Phantom, Solflare, Backpack or any Solana wallet, or sign in. Brace reads your open Phoenix perps (read-only), prices Hedge and Neutralize on each one,
              and builds and simulates every transaction on the server before your wallet signs it. Brace never holds a key.
            </p>
          </div>
          <div className={h.yoursCta}>
            <SignInButton label="Sign in or connect" />
            <form className={h.readForm} action={tab === "hedge" ? "/hedge" : "/hedge/neutralize"} method="get">
              <label className="sr-only" htmlFor="read-a">
                Any Solana wallet address
              </label>
              <input id="read-a" className="input" name="a" placeholder="Or paste a wallet to read its positions" autoComplete="off" spellCheck={false} />
              <button className="btn btn-sm" type="submit">
                Read
              </button>
            </form>
          </div>
        </div>
      ) : mine.error ? (
        <div className={`card ${h.yoursEmpty}`} data-state="error" role="status">
          <strong>Phoenix did not answer for this book.</strong>
          <p className="small muted">{mine.error} The sample below keeps working; reload in a moment for your positions.</p>
        </div>
      ) : !yours.length ? (
        <div className={`card ${h.yoursEmpty}`} data-state="no-positions">
          <div>
            <strong>No open Phoenix positions in {shortAddr(mine.address)}.</strong>
            <p className="small muted">Open a perp on Phoenix from Brace&apos;s terminal; it shows here as soon as Phoenix has it, priced through its next release.</p>
          </div>
          <div className={h.yoursCta}>
            <Link className="btn btn-primary btn-sm" href="/trade/SOL" prefetch={false}>
              Open a position
            </Link>
          </div>
        </div>
      ) : (
        <div className={`card ${h.yoursTable}`}>
          {data.missingPos ? (
            <p className="small" role="status">
              {data.missingPos} is not open in this book any more; showing {seed.position.symbol} instead.
            </p>
          ) : null}
          <div className={h.tableWrap}>
            <table className={h.table}>
              <caption className="sr-only">Your open Phoenix positions, each through its next release</caption>
              <thead>
                <tr>
                  <th scope="col">Position</th>
                  <th scope="col">Notional</th>
                  <th scope="col">Liq price</th>
                  <th scope="col">Next release</th>
                  <th scope="col">Liq odds</th>
                  <th scope="col">Cut to</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {yours.map((r) => (
                  <tr key={r.key} aria-current={!sample && seed.key === r.key ? "true" : undefined} data-testid="your-position">
                    <th scope="row">
                      <span className={h.posName}>
                        {r.symbol} <span className="side" data-side={r.side}>{r.side}</span> <span className="num">{fmtLev(r.leverage)}</span>
                      </span>
                      <small>
                        {r.marginMode} · <span className="num">{fmtUsd(r.collateral, { cents: true })}</span> margin ·{" "}
                        <span className="num" data-sign={Math.sign(Math.round(r.unrealizedPnl * 100))}>
                          {fmtUsd(r.unrealizedPnl, { cents: true, sign: true })}
                        </span>
                      </small>
                    </th>
                    <td className="num">{fmtUsd(r.notional)}</td>
                    <td className="num">
                      {r.liquidationPrice > 0 ? fmtPrice(r.liquidationPrice) : "—"}
                      <small>{r.distance > 0 ? fmtLiqMove(r.side, r.distance) : ""}</small>
                    </td>
                    <td>
                      {r.event ? (
                        <>
                          {r.event.short}
                          <small>{fmtDayEt(iso(r.event.releaseAt))}</small>
                        </>
                      ) : (
                        <span className="faint">none on the slate</span>
                      )}
                    </td>
                    <td className="num">
                      {r.odds ? (
                        <>
                          <b data-band-text={band(r.odds.withEvent)}>{fmtProb(r.odds.withEvent)}</b>
                          <small>quiet {fmtProb(r.odds.quiet)}</small>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="num">
                      {r.cut ? (
                        <>
                          {fmtLev(r.cut.leverage)}
                          <small>→ {fmtProb(r.cut.withEvent)}</small>
                        </>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                    <td>
                      <span className={h.rowActs}>
                        <Link className="btn btn-sm" href={href("hedge", r)} scroll prefetch={false} aria-label={`Hedge ${r.symbol} ${r.side}`}>
                          Hedge
                        </Link>
                        <Link className="btn btn-sm" href={href("neutralize", r)} scroll prefetch={false} aria-label={`Neutralize ${r.symbol} ${r.side}`}>
                          Neutralize
                        </Link>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny faint">
            Read from Phoenix on this page load. Liq odds are Brace&apos;s model through each position&apos;s next release; Hedge buys on World, Neutralize orders on Phoenix,
            both signed in the wallet that owns the book{mine.from === "link" ? " (a linked book is read-only here unless that wallet is connected)" : ""}.
          </p>
        </div>
      )}
      {children}
    </section>
  );
}

/** "Try it on a sample": the calculator on a labelled sample when it is not pricing your own, and the worked examples. */
export function SampleSection({ data, children, examples }: { data: StudioData; children?: React.ReactNode; examples?: React.ReactNode }) {
  const base = data.tab === "hedge" ? "/hedge" : "/hedge/neutralize";
  return (
    <section id="sample" className={h.yours} aria-labelledby="sample-h" data-testid="sample-section">
      <div className={h.sectionHead}>
        <div>
          <span className="eyebrow">Practice · nothing to sign</span>
          <h2 id="sample-h" className="h2">
            Try it on a sample
          </h2>
        </div>
        <span className="small muted">A sample isolated position on the live Phoenix market, priced by the same engine</span>
      </div>
      {children ?? (
        <div className={`card ${h.yoursEmpty}`} data-state="sample-closed">
          <div>
            <strong>The calculator is on your own position above.</strong>
            <p className="small muted">Open a sample instead to try other markets, sides and leverage without a position.</p>
          </div>
          <div className={h.yoursCta}>
            {[
              ["SOL", "long", 20],
              ["BTC", "long", 20],
              ["ETH", "short", 20],
            ].map(([sym, side, lev]) => (
              <Link key={String(sym)} className="btn btn-sm" href={`${base}?sym=${sym}&side=${side}&lev=${lev}&margin=1000#calculator`} prefetch={false}>
                {sym} {side} {lev}x
              </Link>
            ))}
          </div>
        </div>
      )}
      {examples}
    </section>
  );
}
