import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

/** One CSV line to fields. Handles quoted commas and doubled quotes. */
export function splitCsvLine(line) {
  if (!line.includes('"')) return line.split(",");
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}

/** Streams a GTFS file as objects (NJ Transit's stop_times is about 90 MB). */
export async function* readCsv(path) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let header = null;
  for await (const raw of lines) {
    if (!raw.trim()) continue;
    if (!header) {
      header = splitCsvLine(raw.replace(/^\uFEFF/, "")).map((h) => h.trim());
      continue;
    }
    const cells = splitCsvLine(raw);
    const row = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = (cells[i] ?? "").trim();
    yield row;
  }
}

export async function readAll(path) {
  const rows = [];
  for await (const row of readCsv(path)) rows.push(row);
  return rows;
}
