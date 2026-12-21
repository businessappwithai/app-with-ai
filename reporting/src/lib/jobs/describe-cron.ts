/**
 * A five-field cron expression said back in words, so a person who spoke a schedule can hear
 * what will run. UTC, as the runner reads it.
 *
 * It describes the shapes people actually use and answers `null` for the rest: a sentence that
 * is wrong is worse than reading the expression out. Anything `isValidCron` accepts that this
 * does not recognise is therefore read as the expression itself by the caller.
 */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function plainNumber(field: string, min: number, max: number): number | null {
  if (!/^\d{1,2}$/.test(field)) return null;
  const value = Number(field);
  return value >= min && value <= max ? value : null;
}

function clock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} UTC`;
}

export function describeCron(expression: string): string | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  const every = /^\*\/(\d{1,2})$/.exec(minuteField);
  if (every && hourField === "*" && dayField === "*" && monthField === "*" && weekdayField === "*") {
    const step = Number(every[1]);
    return step >= 1 && step <= 59 ? `every ${step} minutes` : null;
  }

  const minute = plainNumber(minuteField, 0, 59);
  if (minute === null) return null;
  if (hourField === "*" && dayField === "*" && monthField === "*" && weekdayField === "*") {
    return `at minute ${minute} of every hour`;
  }

  const hour = plainNumber(hourField, 0, 23);
  if (hour === null || monthField !== "*") return null;
  const time = clock(hour, minute);

  if (dayField === "*" && weekdayField === "*") return `every day at ${time}`;
  if (dayField === "*") {
    const weekday = plainNumber(weekdayField, 0, 7);
    return weekday === null ? null : `every ${WEEKDAYS[weekday % 7]} at ${time}`;
  }
  if (weekdayField === "*") {
    const day = plainNumber(dayField, 1, 31);
    return day === null ? null : `on day ${day} of every month at ${time}`;
  }
  return null;
}
