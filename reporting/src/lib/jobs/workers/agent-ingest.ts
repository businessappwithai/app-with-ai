/** The scheduled poll of an ingestion agent's mailbox, as a job result. */

import { pollDefinition } from "@/lib/agent/ingest/run";
import type { JobResult } from "../types";

export async function runAgentIngest(definitionId: string): Promise<JobResult> {
  const started = Date.now();
  const { counts, error } = await pollDefinition(definitionId, "schedule");
  return {
    success: error === null,
    rowCount: counts.received,
    duration: Date.now() - started,
    ...(error !== null && { error }),
  };
}
