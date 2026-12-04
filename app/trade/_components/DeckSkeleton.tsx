import d from "./deck.module.css";

/** Same footprint as the event deck, so the terminal does not jump when it streams in. */
export function DeckSkeleton() {
  return <div className={d.skeleton} aria-busy="true" aria-label="Loading event risk" />;
}
