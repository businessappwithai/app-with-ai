import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AgentFormPanel } from "@/components/agent/AgentFormPanel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { JOB_FORMATS, JOB_TYPES } from "@/lib/jobs/job-vocabulary";

/**
 * The job form: a report or a saved query, run on a UTC cron schedule or on demand.
 *
 * It posts what `POST /api/jobs` takes (`createJobSchema`), the body the `job.schedule`
 * capability sends the same service. Its fields are the capability's, so an agent (WebMCP) or a
 * voice can fill it; saving is always this form's own button.
 */

type Target = { id: string; name: string };

function useTargets(jobType: string, targetId: string) {
  return useQuery<Target[]>({
    queryKey: ["job-targets", jobType, targetId],
    queryFn: async () => {
      const load = async (query: string) => {
        const res = await fetch(`/api/jobs/targets?type=${jobType}${query}`);
        const body = (await res.json()) as { data?: { items?: Target[] } };
        return body.data?.items ?? [];
      };
      const listed = await load("");
      // A target chosen by id (spoken, or sent by an agent) may not be among the first few.
      if (targetId && !listed.some((t) => t.id === targetId)) {
        return [...(await load(`&id=${encodeURIComponent(targetId)}`)), ...listed];
      }
      return listed;
    },
  });
}

export function NewJobDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [jobType, setJobType] = useState<string>("report");
  const [targetId, setTargetId] = useState("");
  const [cron, setCron] = useState("");
  const [format, setFormat] = useState<string>("csv");
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const targets = useTargets(jobType, targetId);

  const reset = () => {
    setName("");
    setJobType("report");
    setTargetId("");
    setCron("");
    setFormat("csv");
    setIsActive(true);
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          job_type: jobType,
          target_id: targetId,
          schedule_cron: cron.trim() || null,
          parameters: { format },
          is_active: isActive,
        }),
      });
      const body = (await res.json()) as { success?: boolean; error?: { message?: string } };
      if (!res.ok || body.success === false) {
        setError(body.error?.message ?? `Could not create the job (HTTP ${res.status})`);
        return;
      }
      toast.success("Job created");
      queryClient.invalidateQueries({ queryKey: ["job-definitions"] });
      setOpen(false);
      reset();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button data-testid="new-job">
          <Plus className="h-4 w-4 mr-2" />
          New job
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New job</DialogTitle>
          <DialogDescription>
            Run a report or a saved query on a UTC schedule, as you, and keep the file.
          </DialogDescription>
        </DialogHeader>

        <AgentFormPanel
          capability="job.schedule"
          adapter={{
            fields: ["name", "job_type", "target_id", "schedule_cron", "parameters", "is_active"],
            read: () => ({
              name,
              job_type: jobType,
              target_id: targetId || undefined,
              schedule_cron: cron || undefined,
              parameters: { format },
              is_active: isActive,
            }),
            set: (field, value) => {
              if (field === "name") setName(String(value));
              else if (field === "job_type") {
                setJobType(String(value));
                setTargetId("");
              } else if (field === "target_id") setTargetId(String(value ?? ""));
              else if (field === "schedule_cron") setCron(value === null ? "" : String(value));
              else if (field === "is_active") setIsActive(Boolean(value));
              else if (field === "parameters") {
                const chosen = (value as { format?: unknown } | null)?.format;
                if (typeof chosen === "string") setFormat(chosen);
              }
            },
          }}
          requestSave={() => saveRef.current?.click()}
        />

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="job-name">Name</Label>
            <Input
              id="job-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Weekly sales"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="job-type">Runs</Label>
              <Select
                value={jobType}
                onValueChange={(next) => {
                  setJobType(next);
                  setTargetId("");
                }}
              >
                <SelectTrigger id="job-type" data-testid="job-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {JOB_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {type === "report" ? "A report" : "A saved query"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="job-format">File format</Label>
              <Select value={format} onValueChange={setFormat}>
                <SelectTrigger id="job-format" data-testid="job-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {JOB_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="job-target">{jobType === "report" ? "Report" : "Saved query"}</Label>
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger id="job-target" data-testid="job-target">
                <SelectValue placeholder={`Select a ${jobType === "report" ? "report" : "saved query"}`} />
              </SelectTrigger>
              <SelectContent>
                {(targets.data ?? []).map((target) => (
                  <SelectItem key={target.id} value={target.id}>
                    {target.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="job-cron">Schedule (cron, UTC)</Label>
            <Input
              id="job-cron"
              value={cron}
              onChange={(e) => setCron(e.target.value)}
              placeholder="0 7 * * 1 — leave empty to run only on demand"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="job-active" checked={isActive} onCheckedChange={setIsActive} />
            <Label htmlFor="job-active">Active</Label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600" data-testid="job-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            ref={saveRef}
            data-testid="job-save"
            onClick={save}
            disabled={saving || !name.trim() || !targetId}
          >
            {saving ? "Creating..." : "Create job"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
