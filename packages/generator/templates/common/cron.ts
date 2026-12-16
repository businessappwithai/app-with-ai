/**
 * Cron — the one reading of a `%%trigger cron:<expression>` schedule.
 *
 * Five fields, standard cron: minute hour day-of-month month day-of-week. Each
 * field is `*`, a number, a range `a-b`, a step `*\/n` or `a-b/n`, or a comma
 * list of those. Day-of-week runs 0-6 from Sunday (7 is Sunday too); month
 * and day names (`jan`, `mon`) are accepted. As in classic cron, when both
 * day-of-month and day-of-week are restricted a time matches either.
 *
 * Read by the checker (EML680, which refuses an expression this cannot read)
 * and by the generated backend's trigger scheduler, which asks `cronMatches`
 * once a minute. `templates/common/cron.ts` is a byte copy, copied again into
 * every generated backend as `src/common/cron.ts`;
 * `generators/__tests__/model-triggers.test.ts` fails if the two drift. Edit
 * this file, then `cp` it there.
 *
 * No imports, so the copy compiles wherever it lands.
 */

export interface CronSchedule {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  /** Day-of-month was written as something other than `*`. */
  domRestricted: boolean;
  /** Day-of-week was written as something other than `*`. */
  dowRestricted: boolean;
}

export type CronParse = { ok: true; schedule: CronSchedule } | { ok: false; error: string };

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

interface FieldSpec {
  name: string;
  min: number;
  max: number;
  names?: string[];
  /** Offset added to a name's index (months are 1-based). */
  nameBase?: number;
}

const FIELDS: FieldSpec[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { name: "day of week", min: 0, max: 7, names: DAY_NAMES, nameBase: 0 },
];

function readNumber(text: string, spec: FieldSpec): number | string {
  const lower = text.toLowerCase();
  if (spec.names) {
    const index = spec.names.indexOf(lower);
    if (index >= 0) return index + (spec.nameBase ?? 0);
  }
  if (!/^\d+$/.test(text)) return `"${text}" is not a number in the ${spec.name} field`;
  const value = Number(text);
  if (value < spec.min || value > spec.max) {
    return `${value} is outside the ${spec.name} field (${spec.min}-${spec.max})`;
  }
  return value;
}

function readField(text: string, spec: FieldSpec): Set<number> | string {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    if (!part) return `an empty item in the ${spec.name} field`;
    const [range, stepText, extra] = part.split("/");
    if (extra !== undefined) return `"${part}" has two steps in the ${spec.name} field`;
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
        return `"${stepText}" is not a step in the ${spec.name} field`;
      }
      step = Number(stepText);
    }
    let from: number;
    let to: number;
    if (range === "*") {
      from = spec.min;
      to = spec.max;
    } else {
      const bounds = (range ?? "").split("-");
      if (bounds.length > 2) return `"${range}" is not a range in the ${spec.name} field`;
      const start = readNumber(bounds[0] ?? "", spec);
      if (typeof start === "string") return start;
      from = start;
      if (bounds.length === 2) {
        const end = readNumber(bounds[1] ?? "", spec);
        if (typeof end === "string") return end;
        if (end < start) return `"${range}" runs backwards in the ${spec.name} field`;
        to = end;
      } else {
        to = stepText !== undefined ? spec.max : start;
      }
    }
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

/** Read a five-field cron expression, or say why it cannot be read. */
export function parseCron(expression: string): CronParse {
  const parts = (expression ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5) {
    return {
      ok: false,
      error: `a schedule has five fields (minute hour day-of-month month day-of-week), not ${parts.length}`,
    };
  }
  const sets: Set<number>[] = [];
  for (let i = 0; i < 5; i++) {
    const read = readField(parts[i] as string, FIELDS[i] as FieldSpec);
    if (typeof read === "string") return { ok: false, error: read };
    sets.push(read);
  }
  const daysOfWeek = new Set<number>();
  for (const day of sets[4] as Set<number>) daysOfWeek.add(day === 7 ? 0 : day);
  return {
    ok: true,
    schedule: {
      minutes: sets[0] as Set<number>,
      hours: sets[1] as Set<number>,
      daysOfMonth: sets[2] as Set<number>,
      months: sets[3] as Set<number>,
      daysOfWeek,
      domRestricted: parts[2] !== "*",
      dowRestricted: parts[4] !== "*",
    },
  };
}

/** Whether the schedule fires in the minute `at` falls in (local time). */
export function cronMatches(schedule: CronSchedule, at: Date): boolean {
  if (!schedule.minutes.has(at.getMinutes())) return false;
  if (!schedule.hours.has(at.getHours())) return false;
  if (!schedule.months.has(at.getMonth() + 1)) return false;
  const dom = schedule.daysOfMonth.has(at.getDate());
  const dow = schedule.daysOfWeek.has(at.getDay());
  if (schedule.domRestricted && schedule.dowRestricted) return dom || dow;
  if (schedule.domRestricted) return dom;
  if (schedule.dowRestricted) return dow;
  return true;
}
