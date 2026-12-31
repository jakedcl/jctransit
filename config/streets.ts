/** The street map is cut into tiles, so the app loads only the part a route needs. */
export const TILE = 0.02;
/** Points are stored in steps of about a meter. */
export const SCALE = 1e5;
/** Values a way's walking class can take. The bike classes are packed above it. */
export const WALK = 3;

export const tileName = (lon: number, lat: number) => `${Math.floor(lon / TILE + 1e-9)}_${Math.floor(lat / TILE + 1e-9)}`;
