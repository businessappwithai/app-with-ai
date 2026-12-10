/**
 * New Workflow / State Flow — create page.
 *
 * The `kind` search param selects the type: "automation" (workflow) or "state"
 * (state flow). Both create a workflow definition row; the kind determines
 * whether the runtime executes it as a process or enforces it as a state machine.
 */

import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useRuleEntities } from "@/hooks/use-rule-entities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiClient } from "@/lib/api-client";

export const Route = createFileRoute("/admin/workflow-definitions/new")({
  component: NewWorkflowPage,
  validateSearch: (search: Record<string, unknown>) => ({
    kind: (search.kind as string) || "automation",
  }),
});

const OPERATIONS = [
  { value: "CREATE", label: "On Create" },
  { value: "UPDATE", label: "On Update" },
  { value: "DELETE", label: "On Delete" },
  { value: "ALL", label: "Any Operation" },
];

const EMPTY_MERMAID = `flowchart TD
  Start([Start]) --> End([End])`;

function NewWorkflowPage() {
  const navigate = useNavigate();
  const { kind } = useSearch({ from: "/admin/workflow-definitions/new" });
  const isState = kind === "state";
  const title = isState ? "State Flow" : "Workflow";

  const [entityName, setEntityName] = useState("");
  const [name, setName] = useState("");
  const [operation, setOperation] = useState("UPDATE");
  const [description, setDescription] = useState("");
  const [mermaid, setMermaid] = useState(
    isState
      ? `stateDiagram-v2
  [*] --> Draft
  Draft --> Active: Activate
  Active --> Closed: Close
  Closed --> [*]`
      : EMPTY_MERMAID,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const { data: entities = [], isLoading: entitiesLoading } = useRuleEntities();

  const createMutation = useMutation({
    mutationFn: async (data: {
      name: string;
      entity_name: string;
      kind: string;
      operation: string;
      description: string;
      mermaid: string;
    }) => {
      return await apiClient.post("/workflow-definitions", data);
    },
    onSuccess: () => {
      toast.success(`${title} created successfully`);
      navigate({ to: isState ? "/admin/state-flows" : "/admin/workflows-list" });
    },
    onError: (error: Error) => {
      toast.error(`Failed to create ${title.toLowerCase()}: ${error.message}`);
    },
  });

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!entityName) newErrors.entityName = "Entity is required";
    if (!name.trim()) newErrors.name = "Name is required";
    if (!mermaid.trim()) newErrors.mermaid = "Definition is required";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    createMutation.mutate({
      name,
      entity_name: entityName,
      kind: isState ? "state" : "automation",
      operation,
      description,
      mermaid,
    });
  };

  return (
    <div className="min-h-screen bg-card">
      <header className="border-b-4 border-foreground bg-card">
        <div className="max-w-4xl mx-auto px-8 py-8">
          <div className="flex items-center gap-4">
            <Link to={isState ? "/admin/state-flows" : "/admin/workflows-list"}>
              <Button variant="ghost" size="sm" className="rounded-none">
                <ArrowLeft className="h-4 w-4 mr-1" />
                Back
              </Button>
            </Link>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">
                Create {title}
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                {isState
                  ? "Define a state machine that controls how records move through lifecycle stages."
                  : "Define an automated process that runs when records are created, updated, or deleted."}
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-8 py-8">
        <form onSubmit={handleSubmit}>
          <div className="border-2 border-foreground mb-8">
            <div className="bg-muted/40 px-6 py-3 border-b-2 border-foreground">
              <h2 className="text-sm font-semibold uppercase tracking-wider">
                {title} Configuration
              </h2>
            </div>
            <div className="p-6 space-y-6">
              <div className="grid grid-cols-2 gap-6">
                <div>
                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Entity *
                  </Label>
                  <Select value={entityName} onValueChange={setEntityName}>
                    <SelectTrigger className="mt-1 border-2 border-border rounded-none">
                      <SelectValue placeholder="Select entity..." />
                    </SelectTrigger>
                    <SelectContent>
                      {entitiesLoading ? (
                        <SelectItem value="__loading" disabled>
                          Loading…
                        </SelectItem>
                      ) : null}
                      {entities.map((e) => (
                        <SelectItem key={e.value} value={e.value}>
                          {e.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.entityName && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {errors.entityName}
                    </p>
                  )}
                </div>

                <div>
                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Name *
                  </Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      isState
                        ? "e.g. Patient Admission Flow"
                        : "e.g. Auto-assign Department"
                    }
                    className="mt-1 border-2 border-border rounded-none"
                  />
                  {errors.name && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {errors.name}
                    </p>
                  )}
                </div>
              </div>

              {!isState && (
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Trigger Operation
                    </Label>
                    <Select value={operation} onValueChange={setOperation}>
                      <SelectTrigger className="mt-1 border-2 border-border rounded-none">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {OPERATIONS.map((op) => (
                          <SelectItem key={op.value} value={op.value}>
                            {op.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div />
                </div>
              )}

              <div>
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Description
                </Label>
                <Input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What does this do?"
                  className="mt-1 border-2 border-border rounded-none"
                />
              </div>
            </div>
          </div>

          <div className="border-2 border-foreground mb-8">
            <div className="bg-muted/40 px-6 py-3 border-b-2 border-foreground">
              <h2 className="text-sm font-semibold uppercase tracking-wider">
                {isState ? "State Diagram" : "Process Definition"}
              </h2>
              <p className="text-xs text-muted-foreground mt-1">
                {isState
                  ? "Define states and transitions using Mermaid stateDiagram-v2 syntax."
                  : "Define the process flow using Mermaid flowchart syntax."}
              </p>
            </div>
            <div className="p-6">
              <Textarea
                value={mermaid}
                onChange={(e) => setMermaid(e.target.value)}
                rows={12}
                className="font-mono text-sm border-2 border-border rounded-none"
                placeholder={
                  isState
                    ? "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Active"
                    : "flowchart TD\n  Start([Start]) --> Step1[Do something]\n  Step1 --> End([End])"
                }
              />
              {errors.mermaid && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                  {errors.mermaid}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Link to={isState ? "/admin/state-flows" : "/admin/workflows-list"}>
              <Button
                type="button"
                variant="outline"
                className="rounded-none border-2 border-foreground"
              >
                Cancel
              </Button>
            </Link>
            <Button
              type="submit"
              disabled={createMutation.isPending}
              className="bg-foreground text-background hover:bg-foreground/90 rounded-none px-8"
            >
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Save className="h-4 w-4 mr-2" />
              )}
              {createMutation.isPending ? "Creating..." : `Create ${title}`}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
