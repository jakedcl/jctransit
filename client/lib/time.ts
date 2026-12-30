import { TIME_ZONE } from "@config/network";

const clockFormat = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE });
const hourFormat = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" });

export const clock = (at: number) => clockFormat.format(at);
export const dateKey = (at: number) => dateFormat.format(at);

/** Epoch ms of `minutes` after the start of a service day ("20261230"). GTFS counts from noon minus 12 hours. */
const dayStarts = new Map<string, number>();
export function dayStart(day: string): number {
  let start = dayStarts.get(day);
  if (start === undefined) {
    const utcNoon = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6), 12);
    const offsetHours = 12 - Number(hourFormat.format(utcNoon));
    start = utcNoon + (offsetHours - 12) * 3_600_000;
    dayStarts.set(day, start);
  }
  return start;
}

/** Value for a datetime-local input, and back, both in New York time. */
export function toInput(at: number): string {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(at);
  return `${dateKey(at)}T${time}`;
}
export function fromInput(value: string): number | null {
  const m = value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/);
  return m ? dayStart(m[1] + m[2] + m[3]) + (+m[4] * 60 + +m[5]) * 60_000 : null;
}

export const minutesUntil = (at: number, now: number) => Math.max(0, Math.floor((at - now) / 60_000));
