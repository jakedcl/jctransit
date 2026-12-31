import type { Mode } from "./network.ts";

/**
 * Raise this when the shape of the files in client/data changes. The app ignores published
 * data in another format and uses the copy it was built with.
 */
export const DATA_FORMAT = 1;

/** client/data/info.json: what the data job made, and when. */
export type DataInfo = {
  format: number;
  /** When it was made, as an ISO time. */
  built: string;
  /** The last day each agency's schedule covers. */
  through: Record<Mode, string>;
  /** Things a person should look at. */
  problems: string[];
  /** Published copies only: the folder with this build's files. */
  folder?: string;
};

const DAY = 86_400_000;
/** The job runs every day, so this allows for two bad days in a row. */
const TOO_OLD = 3 * DAY;

/** What's wrong with the published data, in words. Empty when it's fresh. */
export function dataProblems(info: DataInfo, now: number): string[] {
  const age = now - Date.parse(info.built);
  return [
    ...(age < TOO_OLD ? [] : [`Schedules were last refreshed ${Math.floor(age / DAY)} days ago`]),
    ...Object.entries(info.through).filter(([, day]) => Date.parse(`${day}T23:59:59-05:00`) < now).map(([mode, day]) => `The ${mode} schedule ended ${day}`),
  ];
}
