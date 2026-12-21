import { describe, expect, test } from "bun:test";
import { describeCron } from "../describe-cron";

describe("describeCron", () => {
  test("says the schedules people actually use", () => {
    expect(describeCron("0 7 * * 1")).toBe("every Monday at 07:00 UTC");
    expect(describeCron("30 18 * * *")).toBe("every day at 18:30 UTC");
    expect(describeCron("0 6 1 * *")).toBe("on day 1 of every month at 06:00 UTC");
    expect(describeCron("*/15 * * * *")).toBe("every 15 minutes");
    expect(describeCron("5 * * * *")).toBe("at minute 5 of every hour");
  });

  test("Sunday is 0 and 7", () => {
    expect(describeCron("0 9 * * 0")).toBe("every Sunday at 09:00 UTC");
    expect(describeCron("0 9 * * 7")).toBe("every Sunday at 09:00 UTC");
  });

  test("a shape it does not recognise is left for the caller to read out as it is", () => {
    expect(describeCron("0 7 * * 1-5")).toBeNull();
    expect(describeCron("0 7 1 6 *")).toBeNull();
    expect(describeCron("0 7 1 * 1")).toBeNull();
    expect(describeCron("nonsense")).toBeNull();
    expect(describeCron("61 7 * * *")).toBeNull();
  });
});
