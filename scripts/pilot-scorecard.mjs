import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const steps = {
  report: ["sign-in", "details", "publish"],
  "recover-draft": ["draft", "reopen", "retry"],
  find: ["search", "filter", "open"],
  handover: ["claim", "review", "confirm"],
};
const tasks = Object.keys(steps);
const header = "participant,task,outcome,help,seconds,stopped_at";

export function blankScorecard() {
  const rows = [header];
  for (let index = 1; index <= 5; index++) {
    for (const task of tasks) rows.push(`P0${index},${task},pending,,,`);
  }
  return rows.join("\n") + "\n";
}

export function summarizeScorecard(source) {
  const [columns, ...lines] = source.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  if (columns !== header || !lines.length) throw new Error("Use the six columns from the blank pilot scorecard.");
  const participants = new Map();
  const observations = [];
  for (const [index, line] of lines.entries()) {
    const cells = line.split(",").map(value => value.trim());
    const [person, task, outcome, help, seconds, stoppedAt] = cells;
    const invalid = reason => { throw new Error(`Row ${index + 2}: ${reason}.`); };
    if (cells.length !== 6 || !/^P\d{2,3}$/.test(person) || !tasks.includes(task)) invalid("use a participant code and one of the four tasks");
    if (!participants.has(person)) participants.set(person, new Set());
    const seen = participants.get(person);
    if (seen.has(task)) invalid("this participant already has an entry for the task");
    seen.add(task);
    if (!["pending", "completed", "stopped"].includes(outcome)) invalid("choose pending, completed or stopped");
    if (outcome === "pending") {
      if (help || seconds || stoppedAt) invalid("leave the observation cells empty for pending tasks");
    } else {
      if (!["yes", "no"].includes(help) || !/^\d+$/.test(seconds) || !Number.isSafeInteger(Number(seconds)) || Number(seconds) < 1) invalid("record yes or no for help and a positive time in whole seconds");
      if (outcome === "stopped" ? !steps[task].includes(stoppedAt) : Boolean(stoppedAt)) invalid("record a valid stopping step only for stopped attempts");
    }
    observations.push({ person, task, outcome, help, seconds: Number(seconds), stoppedAt });
  }
  if ([...participants.values()].some(seen => seen.size !== tasks.length)) throw new Error("Keep all four task rows for each participant. Mark unattempted tasks pending.");

  const results = tasks.map(task => {
    const rows = observations.filter(row => row.task === task);
    const completed = rows.filter(row => row.outcome === "completed");
    const times = completed.map(row => row.seconds).sort((a, b) => a - b);
    const middle = Math.floor(times.length / 2);
    const unaided = completed.filter(row => row.help === "no").length;
    const pending = rows.filter(row => row.outcome === "pending").length;
    const stoppedAt = Object.fromEntries(steps[task].map(step => [step, rows.filter(row => row.stoppedAt === step).length]));
    return {
      task, assigned: rows.length, attempted: rows.length - pending, completed: completed.length, unaided,
      receivedHelp: rows.filter(row => row.help === "yes").length, pending, stoppedAt,
      medianCompletionSeconds: times.length ? (times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2 : null,
      target: pending || rows.length < 5 ? "pending" : unaided / rows.length >= 0.8 ? "met" : "missed",
    };
  });
  return {
    participants: participants.size,
    participantsObserved: new Set(observations.filter(row => row.outcome !== "pending").map(row => row.person)).size,
    participantsReceivingHelp: new Set(observations.filter(row => row.help === "yes").map(row => row.person)).size,
    tasks: results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { init: { type: "string" } } });
    if (values.init && !positionals.length) {
      await mkdir(dirname(values.init), { recursive: true });
      await writeFile(values.init, blankScorecard(), { flag: "wx", mode: 0o600 });
      console.log("Created a blank five-participant scorecard.");
    } else if (!values.init && positionals.length === 1) {
      const bytes = await readFile(positionals[0]);
      // Some spreadsheet editors save CSV files as UTF-16LE.
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf16le" : "utf8";
      console.log(JSON.stringify(summarizeScorecard(bytes.toString(encoding)), null, 2));
    } else throw new Error("Use --init with a new CSV path, or supply an existing CSV file to summarise it.");
  } catch (error) {
    console.error(error.code === "EEXIST" ? "A scorecard already exists at this path. Choose a new path for another round." : error.message);
    process.exitCode = 1;
  }
}
