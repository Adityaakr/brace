import { brandFor, type Brand } from "../_lib/brands";

/**
 * A source, venue or data provider as its official mark, instead of a
 * coloured dot or a bare name: Polymarket, Hyperliquid, Kalshi, Phoenix, the
 * Fed, BLS, DefiLlama and the rest (marks and their origins in
 * app/_lib/brands.ts). One component so every chip, row, crowd line and
 * citation in the app reads the same.
 *
 * The mark is a local file at a fixed aspect ratio (width/height attributes),
 * sized to the surrounding text by CSS, so it never shifts the layout while
 * it loads. A name with no mark renders as plain text, unchanged.
 * No client code: it renders on the server and inside client components alike.
 * Styles are two short global classes (globals.css, "Source marks"): a page
 * can carry a hundred of these, so the markup stays small.
 */

/** The mark alone, sized to the text around it. */
export function SourceLogo({ brand, alt = brand.name, className }: { brand: Brand; alt?: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- sub-3 KB local marks at text size; the optimiser would only add a hop.
    <img
      src={brand.src}
      alt={alt}
      width={brand.w}
      height={18}
      className={`sm${brand.fill || brand.bg ? " sm-t" : ""}${className ? ` ${className}` : ""}`}
      style={brand.bg ? { background: brand.bg } : undefined}
    />
  );
}

export interface SourceBadgeProps {
  /** A registry key ("polymarket"), a crowd source id, or the name as the data spells it ("Federal Reserve G.17"). */
  source: string;
  /** Text to show beside the mark; defaults to the source as given. */
  label?: React.ReactNode;
  /** Show the mark only (the name becomes its alt text). */
  logoOnly?: boolean;
  className?: string;
}

/**
 * The mark followed by the name. Screen readers hear the name once: the mark
 * carries it as alt text and the visible copy is hidden from them when it is
 * the same words.
 */
export function SourceBadge({ source, label, logoOnly, className }: SourceBadgeProps) {
  const brand = brandFor(source);
  // A bare id ("polymarket", "fed") shows as the brand's own name.
  const text = label ?? (brand && source === source.toLowerCase() && !source.includes(" ") ? brand.name : source);
  if (!brand) return logoOnly ? <span className={className}>{text}</span> : <>{text}</>;
  const cls = className ? `sb ${className}` : "sb";
  if (logoOnly) {
    return (
      <span className={cls} title={typeof text === "string" ? text : brand.name}>
        <SourceLogo brand={brand} alt={typeof text === "string" ? text : brand.name} />
      </span>
    );
  }
  const same = typeof text === "string" && text.trim().toLowerCase() === brand.name.toLowerCase();
  return (
    <span className={cls}>
      <SourceLogo brand={brand} alt={same ? brand.name : ""} />
      <span aria-hidden={same ? true : undefined}>{text}</span>
    </span>
  );
}

/** Sources as a sentence of badges: "A", "A and B", "A, B and C". */
export function SourceList({ items }: { items: { source: string; label?: string }[] }) {
  return (
    <>
      {items.map((it, i) => (
        <span key={it.source}>
          {i ? (i === items.length - 1 ? " and " : ", ") : null}
          <SourceBadge source={it.source} label={it.label} />
        </span>
      ))}
    </>
  );
}
