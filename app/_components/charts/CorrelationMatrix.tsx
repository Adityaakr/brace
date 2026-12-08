import type { CSSProperties } from "react";
import c from "./stat-charts.module.css";

/**
 * An N×N correlation matrix as a table: each cell tinted by its value (violet
 * for positive, coral for negative, stronger with |ρ|) and printed, so colour
 * is never the only cue. The base market's row and column are outlined.
 * Server-renderable, no client JS.
 */
/** `fill`: in a flex column of fixed height, the matrix grows to it (its rows get taller) instead of leaving space below. */
export function CorrelationMatrix({ symbols, values, base, caption, fill }: { symbols: string[]; values: (number | null)[][]; base?: string; caption: string; fill?: boolean }) {
  return (
    <div className={c.matrixWrap} data-fill={fill ? "" : undefined}>
      <table className={c.matrix}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Market</span>
            </th>
            {symbols.map((s) => (
              <th key={s} scope="col" data-base={s === base ? "" : undefined}>
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {symbols.map((row, i) => (
            <tr key={row}>
              <th scope="row" data-base={row === base ? "" : undefined}>
                {row}
              </th>
              {symbols.map((col, j) => {
                const v = values[i]?.[j] ?? null;
                if (i === j)
                  return (
                    <td key={col} data-self="">
                      1
                    </td>
                  );
                return (
                  <td
                    key={col}
                    data-neg={v !== null && v < 0 ? "" : undefined}
                    data-base={row === base || col === base ? "" : undefined}
                    style={{ "--a": v === null ? "0%" : `${Math.round(Math.min(1, Math.abs(v)) * 70)}%` } as CSSProperties}
                    title={`${row} / ${col}: ${v === null ? "not enough shared hours" : v.toFixed(2)}`}
                  >
                    {v === null ? "—" : v.toFixed(2).replace("-", "−")}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The matrix's colour key: −1 to +1. */
export function CorrelationScale() {
  return (
    <span className={c.scale} aria-hidden="true">
      −1 <i /> +1
    </span>
  );
}
