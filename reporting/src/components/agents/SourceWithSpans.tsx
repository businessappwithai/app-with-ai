import type { ReactNode } from "react";

export interface Span {
  field: string;
  start: number;
  end: number;
}

/**
 * The text an agent read, with the words each extracted value came from marked and labelled by
 * the field they filled. Overlapping spans are drawn once, under the first field that claims them.
 */
export function SourceWithSpans({ text, spans }: { text: string; spans: Span[] }) {
  const ordered = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const span of ordered) {
    if (span.start < at || span.end > text.length) continue;
    if (span.start > at) parts.push(text.slice(at, span.start));
    parts.push(
      <mark
        key={`${span.field}-${span.start}`}
        data-testid={`span-${span.field}`}
        className="rounded bg-tremor-brand-muted px-0.5 text-tremor-content-strong"
        title={span.field}
      >
        {text.slice(span.start, span.end)}
        <sup className="ml-0.5 text-[10px] text-tremor-brand">{span.field}</sup>
      </mark>
    );
    at = span.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-tremor-default text-tremor-content-strong">
      {parts}
    </pre>
  );
}
