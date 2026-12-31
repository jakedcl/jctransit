/**
 * The steps of .github/workflows/schedules.yml around `npm run data:build`.
 * .published holds the data branch as it is now; .publish is what goes there next.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_FORMAT } from "../config/data.ts";

const ROOT = join(import.meta.dirname, "..");
const [OLD, NEW, DATA, TILES] = [".published", ".publish", "client/data", "client/public/streets"].map((p) => join(ROOT, p));
const NOTES = join(ROOT, ".data-notes.json");
const DAY = 86_400_000;
const TITLE = "Data needs attention";
const read = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));
const age = (iso) => (Date.now() - Date.parse(iso)) / DAY;
const notes = () => (existsSync(NOTES) ? read(NOTES) : []);
const note = (text) => writeFileSync(NOTES, JSON.stringify([...notes(), text]));
const published = () => (existsSync(join(OLD, "info.json")) ? read(OLD, "info.json") : null);

/** Starts from the published copy when it's newer, so an agency that fails today keeps yesterday's schedule. */
function start() {
  rmSync(NOTES, { force: true });
  const own = read(DATA, "info.json");
  if (age(own.built) > 90) note("The backup copy inside the app is over 90 days old. Run `npm run data:build` and deploy.");
  const old = published();
  if (old?.format !== DATA_FORMAT) return;
  if (old.built > own.built) for (const name of ["transit", "shapes", "docks"]) cpSync(join(OLD, old.folder, `${name}.json`), join(DATA, `${name}.json`));
  const streets = read(OLD, old.folder, "streets.json");
  if (streets.built > read(DATA, "streets.json").built) {
    rmSync(TILES, { recursive: true, force: true });
    cpSync(join(OLD, `streets-${streets.version}`), TILES, { recursive: true });
    cpSync(join(OLD, old.folder, "streets.json"), join(DATA, "streets.json"));
  }
}

function streets() {
  const before = read(DATA, "streets.json");
  const forced = process.env.FORCE === "true";
  if (age(before.built) < 30 && !forced) return;
  try {
    execFileSync("npm", ["run", "streets:build"], { cwd: ROOT, stdio: "inherit" });
  } catch {
    // The build writes nothing until every download has worked, so the old streets are still there.
    if (age(before.built) > 45 || forced) note(`The street map couldn't be rebuilt. It's ${Math.floor(age(before.built))} days old.`);
  }
}

function pack() {
  const info = read(DATA, "info.json");
  const index = read(DATA, "streets.json");
  const folder = info.built.replace(/\D/g, "").slice(0, 14);
  rmSync(NEW, { recursive: true, force: true });
  mkdirSync(join(NEW, folder), { recursive: true });
  // Apps already open are still reading the last copy.
  const old = published();
  if (old) {
    const { version } = read(OLD, old.folder, "streets.json");
    for (const dir of [old.folder, `streets-${version}`]) cpSync(join(OLD, dir), join(NEW, dir), { recursive: true });
  }
  for (const name of ["transit", "shapes", "docks", "streets"]) cpSync(join(DATA, `${name}.json`), join(NEW, folder, `${name}.json`));
  cpSync(TILES, join(NEW, `streets-${index.version}`), { recursive: true });
  writeFileSync(join(NEW, "info.json"), JSON.stringify({ ...info, folder }));
}

/** One open issue lists everything wrong. No problems closes it. */
function report() {
  const failed = process.env.RESULT !== "success";
  const problems = [
    ...(failed ? ["Today's refresh failed, so the app is still using the last published data."] : read(DATA, "info.json").problems),
    ...notes(),
  ];
  const gh = (...args) => execFileSync("gh", args, { cwd: ROOT, encoding: "utf8" }).trim();
  const [open] = JSON.parse(gh("issue", "list", "--state", "open", "--search", `in:title "${TITLE}"`, "--json", "number,title,body")).filter((i) => i.title === TITLE);
  if (!problems.length) {
    if (open) gh("issue", "close", String(open.number), "--comment", "Sorted: today's refresh found no problems.");
    return;
  }
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
  const list = problems.map((p) => `- ${p}`).join("\n");
  const body = `${list}\n\nFrom the daily [data refresh](https://github.com/${repo}/actions/runs/${run}). This closes itself once a refresh finds nothing wrong.`;
  if (!open) gh("issue", "create", "--title", TITLE, "--body", body, "--assignee", repo.split("/")[0]);
  // Only write again when something changed, so it doesn't send the same email every day.
  else if (!open.body.startsWith(`${list}\n\n`)) {
    gh("issue", "edit", String(open.number), "--body", body);
    gh("issue", "comment", String(open.number), "--body", `The list changed:\n\n${list}`);
  }
}

const steps = { start, streets, pack, report };
const step = steps[process.argv[2]];
if (!step) throw new Error(`Use one of: ${Object.keys(steps).join(", ")}`);
step();
