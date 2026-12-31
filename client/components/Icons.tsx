import type { Mode } from "@config/network";

const PATHS = {
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.8-1.7L20 20",
  locate: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-13v3m0 10v3m8-8h-3M7 12H4",
  layers: "m12 4 8 4.5-8 4.5-8-4.5L12 4Zm-8 9 8 4.5 8-4.5",
  back: "m14 6-6 6 6 6",
  next: "m10 6 6 6-6 6",
  alert: "M12 4.5 3.5 19h17L12 4.5Zm0 5.5v4m0 2.6v.1",
  swap: "M8 4v15m0 0-3.5-3.5M8 19l3.5-3.5M16 20V5m0 0-3.5 3.5M16 5l3.5 3.5",
  walk: "M12.5 5.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4ZM12 8.5 10.5 14l3.5 3 1 5M10.5 14 9 18l-2.5 4M12 8.5l-3.5 2L7.5 14M12 8.5l2 3 3 1.3",
  pin: "M12 21s6.5-6 6.5-11a6.5 6.5 0 1 0-13 0c0 5 6.5 11 6.5 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  check: "m5 12.5 4.5 4.5L19 7.5",
  star: "m12 4 2.4 5.1 5.6.7-4.1 3.8 1.1 5.5L12 16.4l-5 2.7 1.1-5.5L4 9.8l5.6-.7L12 4Z",
  close: "m6 6 12 12M18 6 6 18",
  refresh: "M19 12a7 7 0 1 1-2.1-5M19 4v4h-4",
} as const;

export function Icon({ name, size = 22, fill = false }: { name: keyof typeof PATHS; size?: number; fill?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export const MODE_GLYPH: Record<Mode, string> = {
  path: "M7 4h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 7h14M8.5 14.2v.1m7-.1v.1M8 17l-2 3m10-3 2 3",
  rail: "M9 3h6m-3 0v3M8 6h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm-2 6h12M9 14.7v.1m6-.1v.1M8.5 17 7 20m8.5-3 1.5 3",
  ferry: "M4 14h16l-2 4.5H6L4 14Zm2.5 0V9.5h11V14M10 9.5V6h4v3.5M3 21c1.5 0 1.5-1 3-1s1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1",
  bus: "M6.5 4h11A1.5 1.5 0 0 1 19 5.5V17H5V5.5A1.5 1.5 0 0 1 6.5 4ZM5 11.5h14M8 14.3v.1m8-.1v.1M7 17v2.5m10-2.5v2.5",
};

export function ModeIcon({ mode, size = 20 }: { mode: Mode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={MODE_GLYPH[mode]} />
    </svg>
  );
}

export const BIKE_GLYPH = "M6 19a3.8 3.8 0 1 0 0-7.6A3.8 3.8 0 0 0 6 19Zm12 0a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6ZM6 15.2l3.2-6.7h6.3L12 15.2H6Zm12 0L14.8 6H17M8 8.5h2.5";
export function BikeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={BIKE_GLYPH} />
    </svg>
  );
}
