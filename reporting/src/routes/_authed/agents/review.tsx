import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { SourceWithSpans, type Span } from "@/components/agents/SourceWithSpans";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authed/agents/review")({
  component: AgentReviewPage,
});

interface ReviewItem {
  id: string;
  agent: string;
  capability: string;
  sender: string | null;
  subject: string | null;
  sourceText: string;
  extracted: Record<string, unknown>;
  fixed: Record<string, unknown>;
  provenance: Record<string, { start: number | null; end: number | null; pointer: string | null; confidence: number }>;
  verdicts: { validation?: { ok: boolean; issues: Array<{ path: string; message: string }> } } | null;
  confidence: number | null;
  reason: string | null;
  createdAt: string;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  const body = (await response.json().catch(() => null)) as
    | { success: true; data: T }
    | { success: false; error?: { message?: string } }
    | null;
  if (!response.ok || !body || !body.success) {
    throw new Error((body && !body.success && body.error?.message) || `Request failed (${response.status})`);
  }
  return body.data;
}

function ReviewCard({ item }: { item: ReviewItem }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => JSON.stringify(item.extracted, null, 2));
  const spans: Span[] = Object.entries(item.provenance).flatMap(([field, p]) =>
    p.start !== null && p.end !== null ? [{ field, start: p.start, end: p.end }] : []
  );
  const issues = item.verdicts?.validation?.issues ?? [];

  const act = useMutation({
    mutationFn: async (action: "approve" | "reject") => {
      let values: Record<string, unknown> | undefined;
      if (action === "approve") {
        try {
          const parsed: unknown = JSON.parse(draft);
          if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
          values = parsed as Record<string, unknown>;
        } catch {
          throw new Error("The values must be a JSON object.");
        }
      }
      return call(`/api/agent/review/${item.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "approve" ? { action, values } : { action }),
      });
    },
    onSuccess: (_data, action) => {
      toast.success(action === "approve" ? "Carried out" : "Rejected");
      void queryClient.invalidateQueries({ queryKey: ["agent-review"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card data-testid="review-item">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-tremor-title">
          {item.subject ?? item.agent}
          <Badge variant="secondary">{item.agent}</Badge>
          <Badge variant="outline">{item.capability}</Badge>
        </CardTitle>
        <p className="text-tremor-default text-tremor-content">
          {item.sender ? `From ${item.sender} · ` : ""}
          {item.reason}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="mb-2 font-medium text-tremor-default text-tremor-content-strong">What the agent read</h3>
          <div className="max-h-80 overflow-auto rounded border border-tremor-border p-3">
            <SourceWithSpans text={item.sourceText} spans={spans} />
          </div>
        </div>
        <div>
          <h3 className="mb-2 font-medium text-tremor-default text-tremor-content-strong">
            What it will do{item.confidence !== null ? ` · confidence ${item.confidence.toFixed(2)}` : ""}
          </h3>
          <Textarea
            aria-label="Extracted values"
            className="min-h-40 font-mono text-xs"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {Object.keys(item.fixed).length > 0 && (
            <p className="mt-2 text-tremor-label text-tremor-content">
              Set by the agent, not the message: {Object.keys(item.fixed).join(", ")}
            </p>
          )}
          {issues.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-tremor-default text-red-600" data-testid="review-issues">
              {issues.map((issue) => (
                <li key={`${issue.path}-${issue.message}`}>
                  {issue.path || "input"}: {issue.message}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <Button onClick={() => act.mutate("approve")} disabled={act.isPending}>
              Approve
            </Button>
            <Button variant="secondary" onClick={() => act.mutate("reject")} disabled={act.isPending}>
              Reject
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function AgentReviewPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["agent-review"],
    queryFn: () => call<{ items: ReviewItem[] }>("/api/agent/review"),
    refetchInterval: 30_000,
  });

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Agent review"
        description="Requests an ingestion agent would not carry out on its own. Check what it read, correct the values, then approve or reject."
        badge={data ? <Badge>{data.items.length} waiting</Badge> : undefined}
      />
      {isLoading && <p className="text-tremor-content">Loading…</p>}
      {error && <p className="text-red-600">{(error as Error).message}</p>}
      {data && data.items.length === 0 && (
        <p className="text-tremor-content" data-testid="review-empty">
          Nothing is waiting for review.
        </p>
      )}
      {data?.items.map((item) => <ReviewCard key={item.id} item={item} />)}
    </div>
  );
}
