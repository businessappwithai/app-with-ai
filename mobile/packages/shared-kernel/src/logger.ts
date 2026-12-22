// logger.ts — structured; adapters may swap for pino/console. Never console.log in packages.
export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

type Sink = (line: string) => void;

export class ConsoleLogger implements Logger {
  constructor(
    private readonly level: LogLevel = "info",
    private readonly bindings: Record<string, unknown> = {},
    private readonly sink: Sink = (l) => console.log(l),
  ) {}

  private emit(level: LogLevel, msg: string, meta?: Record<string, unknown>): void {
    if (ORDER[level] < ORDER[this.level]) return;
    this.sink(JSON.stringify({
      t: new Date().toISOString(), level, msg, ...this.bindings, ...(meta ?? {}),
    }));
  }

  debug(m: string, meta?: Record<string, unknown>): void { this.emit("debug", m, meta); }
  info(m: string, meta?: Record<string, unknown>): void { this.emit("info", m, meta); }
  warn(m: string, meta?: Record<string, unknown>): void { this.emit("warn", m, meta); }
  error(m: string, meta?: Record<string, unknown>): void { this.emit("error", m, meta); }
  child(b: Record<string, unknown>): Logger {
    return new ConsoleLogger(this.level, { ...this.bindings, ...b }, this.sink);
  }
}

/** Silent logger for tests. */
export const nullLogger: Logger = {
  debug() {}, info() {}, warn() {}, error() {},
  child() { return nullLogger; },
};
