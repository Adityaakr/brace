/** Line icons, 24px grid, drawn in currentColor. A short fixed set: no icon font, no emoji. */
const PATHS = {
  today: "M4 12h3l2.5-6 5 12 2.5-6H20",
  calendar: "M4.5 7.5h15M8 3.5v3M16 3.5v3M5.5 5.5h13a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1ZM8 12h2M12 12h2M16 12h0M8 16h2M12 16h2",
  markets: "M4 19.5h16M6.5 16V11M10.5 16V6M14.5 16v-7M18.5 16V8.5",
  risk: "M12 3.5 4.5 6.5v5c0 4.4 3.2 7.7 7.5 9 4.3-1.3 7.5-4.6 7.5-9v-5L12 3.5ZM12 8.5v4.5M12 16v.2",
  board: "M4.5 4.5h15v15h-15zM4.5 10h15M10 10v9.5",
  receipt: "M6.5 3.5h11v17l-2.75-1.6L12 20.5l-2.75-1.6L6.5 20.5zM9.5 8h5M9.5 11.5h5M9.5 15h3",
  target: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM12 12.5v-1",
  bell: "M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14l1.5-2ZM10 20.5h4",
  bolt: "M13 3.5 5.5 13.5H12l-1 7 7.5-10H12l1-7Z",
  odds: "M4.5 19.5h15M7 16.5v-4M12 16.5V7.5M17 16.5v-7M5 9.5l5-4 4 3 5-4",
  arrow: "M5 12h14M13 6l6 6-6 6",
  external: "M14 4.5h5.5V10M19.5 4.5 11 13M17 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H10",
  search: "M11 18.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM20.5 20.5l-4-4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  close: "M6 6l12 12M18 6 6 18",
  play: "M8 5.5v13l10-6.5-10-6.5Z",
  wallet: "M4.5 7.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-10Zm0 0V6.5a2 2 0 0 1 2-2h9M16 13.5h.01",
  spark: "M11 3.5l1.7 4.8 4.8 1.7-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7L11 3.5ZM18 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z",
  send: "M12 19.5v-15M5.5 11 12 4.5l6.5 6.5",
  stop: "M7.5 7.5h9v9h-9z",
  plus: "M12 5v14M5 12h14",
  copy: "M9 9.5h9.5a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1ZM5.5 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.5",
  retry: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  chevron: "M9 6l6 6-6 6",
  history: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4M12 8v4.5l3 2",
  down: "M12 5v14M6 13l6 6 6-6",
  signal: "M4.5 9.5a10.5 10.5 0 0 1 15 0M7.5 12.8a6.4 6.4 0 0 1 9 0M10.4 16a2.3 2.3 0 0 1 3.2 0M12 19.2h.01",
  offline: "M4.5 9.5a10.5 10.5 0 0 1 4-2.4M14 6.6a10.5 10.5 0 0 1 5.5 2.9M7.5 12.8a6.4 6.4 0 0 1 2.8-1.6M16.5 12.8l-.5-.4M10.4 16a2.3 2.3 0 0 1 3.2 0M12 19.2h.01M4 4l16 16",
  clock: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM12 7.5V12l3 2",
  bank: "M4 9.5 12 4.5l8 5M5.5 10v7.5M9.5 10v7.5M14.5 10v7.5M18.5 10v7.5M4 19.5h16",
  percent: "M18.5 5.5l-13 13M7.5 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM16.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  briefcase: "M5.5 8h13a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M4.5 13h15",
  layers: "M12 4.5l8 4-8 4-8-4 8-4ZM4 12.5l8 4 8-4M4 16.5l8 4 8-4",
  coin: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17ZM14.5 9.5c-.4-1-1.3-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.1-.5-2.5-1.5M12 6.5V8M12 16v1.5",
  drop: "M12 3.5c3 4 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2.5-6 5.5-10Z",
  flag: "M5.5 20.5v-16M5.5 4.5h11l-2 4 2 4h-11",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
