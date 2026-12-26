/**
 * New Workflow / State Flow — create page.
 *
 * The `kind` search param selects the type: "automation" (workflow) or "state"
 * (state flow). Both create a workflow definition row; the kind determines
 * whether the runtime executes it as a process or enforces it as a state machine.
 *
 * For state flows, the page shows the same visual editor the edit page uses
 * and checks whether the selected entity already has one.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Circle,
  Edit3,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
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
import { rich, t } from "@/lib/translate";

export const Route = createFileRoute("/admin/workflow-definitions/new")({
  component: NewWorkflowPage,
  validateSearch: (search: Record<string, unknown>) => ({
    kind: (search.kind as string) || "automation",
  }),
});

const OPERATIONS = [
  { value: "CREATE", get label() {
                       return t("workflowNew.onCreate");
                     } },
  { value: "UPDATE", get label() {
                       return t("workflowNew.onUpdate");
                     } },
  { value: "DELETE", get label() {
                       return t("workflowNew.onDelete");
                     } },
  { value: "ALL", get label() {
                    return t("workflowNew.anyOperation");
                  } },
];

const STATUS_TRIGGER_PREFIX = "ENTER:";

const EMPTY_MERMAID = `flowchart TD
  Start([Start]) --> End([End])`;

const DEFAULT_STATE_MERMAID = `stateDiagram-v2
  [*] --> Draft
  Draft --> Active: Activate
  Active --> Closed: Close
  Closed --> [*]`;

/* ── State Graph helpers (shared with the edit page) ────────────── */

interface StateEdge { from: string; to: string; label?: string; }

function parseMermaidStates(mermaid: string): {
  states: string[]; initial: string | null; terminal: string[]; edges: StateEdge[];
} {
  const states = new Set<string>();
  const edges: StateEdge[] = [];
  const terminal = new Set<string>();
  let initial: string | null = null;
  for (const line of mermaid.split("\n")) {
    const m = line.trim().match(/^(\[\*\]|[\w]+)\s*-->\s*(\[\*\]|[\w]+)(?:\s*:\s*(.+))?$/);
    if (!m) continue;
    const [, from, to, label] = m;
    if (from === "[*]" && to !== "[*]") { initial = to!; states.add(to!); }
    else if (to === "[*]" && from !== "[*]") { terminal.add(from!); states.add(from!); }
    else if (from !== "[*]" && to !== "[*]") { states.add(from!); states.add(to!); edges.push({ from: from!, to: to!, label: label?.trim() }); }
  }
  return { states: Array.from(states), initial, terminal: Array.from(terminal), edges };
}

function buildMermaid(
  states: string[], initial: string | null, terminal: Set<string>, edges: StateEdge[],
): string {
  const lines = ["stateDiagram-v2"];
  if (initial) lines.push(`  [*] --> ${initial}`);
  for (const e of edges) {
    lines.push(e.label ? `  ${e.from} --> ${e.to} : ${e.label}` : `  ${e.from} --> ${e.to}`);
  }
  for (const t of terminal) lines.push(`  ${t} --> [*]`);
  return lines.join("\n");
}

function toIdentifier(name: string): string {
  return name.trim().replace(/\s+/g, "_").replace(/[^a-zA-Z0-9_]/g, "").replace(/^_+|_+$/g, "");
}

function fmt(name: string): string {
  return name
    .replace(/^bus_/, "")
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function StateGraphView({ mermaid }: { mermaid: string }) {
  const parsed = parseMermaidStates(mermaid);
  if (parsed.states.length === 0) return null;

  const stateOrder = [
    ...(parsed.initial ? [parsed.initial] : []),
    ...parsed.states.filter((s) => s !== parsed.initial && !parsed.terminal.includes(s)),
    ...parsed.terminal.filter((s) => s !== parsed.initial),
  ];
  const nodeW = 120;
  const nodeH = 36;
  const gapX = 40;
  const gapY = 60;
  const cols = Math.min(stateOrder.length, 4);
  const rows = Math.ceil(stateOrder.length / cols);
  const svgW = cols * (nodeW + gapX) + gapX;
  const svgH = rows * (nodeH + gapY) + gapY + 50;
  const pos = (i: number) => ({
    x: gapX + (i % cols) * (nodeW + gapX),
    y: gapY + Math.floor(i / cols) * (nodeH + gapY),
  });
  const posMap = new Map(stateOrder.map((s, i) => [s, pos(i)]));

  return (
    <div>
      <div className="overflow-auto rounded-lg border border-border bg-muted/20 p-2">
        <svg width={svgW} height={svgH} className="text-foreground">
          <defs>
            <marker id="arrow-new" markerWidth={8} markerHeight={8} refX={7} refY={4} orient="auto">
              <path d="M0,0 L8,4 L0,8 Z" className="fill-muted-foreground/60" />
            </marker>
          </defs>
          {parsed.initial && posMap.has(parsed.initial) && (
            <g>
              <circle cx={posMap.get(parsed.initial)!.x + nodeW / 2} cy={posMap.get(parsed.initial)!.y - 18} r={6} className="fill-blue-500" />
              <line
                x1={posMap.get(parsed.initial)!.x + nodeW / 2} y1={posMap.get(parsed.initial)!.y - 12}
                x2={posMap.get(parsed.initial)!.x + nodeW / 2} y2={posMap.get(parsed.initial)!.y}
                className="stroke-blue-500" strokeWidth={2} markerEnd="url(#arrow-new)"
              />
            </g>
          )}
          {parsed.edges.map((e, i) => {
            const fp = posMap.get(e.from);
            const tp = posMap.get(e.to);
            if (!fp || !tp) return null;
            const x1 = fp.x + nodeW / 2;
            const y1 = fp.y + nodeH;
            const x2 = tp.x + nodeW / 2;
            const y2 = tp.y;
            return (
              <g key={i}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-muted-foreground/40" strokeWidth={1.5} markerEnd="url(#arrow-new)" />
                {e.label && (
                  <text x={(x1 + x2) / 2 + 4} y={(y1 + y2) / 2} className="fill-muted-foreground text-[9px]">{e.label}</text>
                )}
              </g>
            );
          })}
          {parsed.terminal.map((t) => {
            const p = posMap.get(t);
            if (!p) return null;
            const cx = p.x + nodeW / 2;
            const cy = p.y + nodeH + 24;
            return (
              <g key={`term-${t}`}>
                <line x1={cx} y1={p.y + nodeH} x2={cx} y2={cy - 8} className="stroke-emerald-500" strokeWidth={2} markerEnd="url(#arrow-new)" />
                <circle cx={cx} cy={cy} r={8} className="fill-none stroke-emerald-500" strokeWidth={2} />
                <circle cx={cx} cy={cy} r={4} className="fill-emerald-500" />
              </g>
            );
          })}
          {stateOrder.map((state, i) => {
            const { x, y } = pos(i);
            const isInit = state === parsed.initial;
            const isTerm = parsed.terminal.includes(state);
            const fill = isInit ? "fill-blue-50 dark:fill-blue-950" : isTerm ? "fill-emerald-50 dark:fill-emerald-950" : "fill-card";
            const stroke = isInit ? "stroke-blue-400" : isTerm ? "stroke-emerald-400" : "stroke-border";
            return (
              <g key={state}>
                <rect x={x} y={y} width={nodeW} height={nodeH} rx={8} className={`${fill} ${stroke}`} strokeWidth={2} />
                <text x={x + nodeW / 2} y={y + nodeH / 2 + 1} textAnchor="middle" dominantBaseline="middle" className="fill-foreground text-xs font-medium" style={{ fontSize: 11 }}>
                  {fmt(state)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><Circle className="h-2.5 w-2.5 fill-blue-500 text-blue-500" /> {t("common.initial")}</span>
        <span className="flex items-center gap-1"><CheckCircle className="h-2.5 w-2.5 text-emerald-500" /> {t("common.terminal")}</span>
        <span className="ms-auto text-muted-foreground/60">{t("common.statesTransitions", { states: parsed.states.length, transitions: parsed.edges.length })}</span>
      </div>
    </div>
  );
}

function InlineStateFlowEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (mermaid: string) => void;
}) {
  const parsed = parseMermaidStates(value);
  const [states, setStates] = useState<string[]>(parsed.states.length > 0 ? parsed.states : []);
  const [initial, setInitial] = useState<string | null>(parsed.initial);
  const [terminal, setTerminal] = useState<Set<string>>(new Set(parsed.terminal));
  const [edges, setEdges] = useState<StateEdge[]>(parsed.edges);
  const [newState, setNewState] = useState("");
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [newFrom, setNewFrom] = useState("");
  const [newTo, setNewTo] = useState("");
  const [newLabel, setNewLabel] = useState("");

  const mermaid = buildMermaid(states, initial, terminal, edges);
  const hasStates = states.length > 0;

  const sync = (s: string[], i: string | null, t: Set<string>, e: StateEdge[]) => {
    onChange(buildMermaid(s, i, t, e));
  };

  const addState = () => {
    const id = toIdentifier(newState);
    if (!id || states.includes(id)) return;
    const next = [...states, id];
    const nextInit = initial ?? id;
    setStates(next);
    setInitial(nextInit);
    setNewState("");
    sync(next, nextInit, terminal, edges);
  };

  const removeState = (s: string) => {
    const nextStates = states.filter((x) => x !== s);
    const nextEdges = edges.filter((e) => e.from !== s && e.to !== s);
    const nextInit = initial === s ? null : initial;
    const nextTerm = new Set(terminal); nextTerm.delete(s);
    setStates(nextStates);
    setEdges(nextEdges);
    setInitial(nextInit);
    setTerminal(nextTerm);
    sync(nextStates, nextInit, nextTerm, nextEdges);
  };

  const startRename = (i: number) => {
    setRenamingIdx(i);
    setRenameValue(states[i]!);
  };

  const confirmRename = () => {
    if (renamingIdx === null) return;
    const oldName = states[renamingIdx]!;
    const id = toIdentifier(renameValue);
    if (!id || (id !== oldName && states.includes(id))) { setRenamingIdx(null); return; }
    const nextStates = states.map((s, i) => i === renamingIdx ? id : s);
    const nextEdges = edges.map((e) => ({
      from: e.from === oldName ? id : e.from,
      to: e.to === oldName ? id : e.to,
      label: e.label,
    }));
    const nextInit = initial === oldName ? id : initial;
    const nextTerm = new Set(terminal);
    if (nextTerm.has(oldName)) { nextTerm.delete(oldName); nextTerm.add(id); }
    setStates(nextStates);
    setEdges(nextEdges);
    setInitial(nextInit);
    setTerminal(nextTerm);
    setRenamingIdx(null);
    sync(nextStates, nextInit, nextTerm, nextEdges);
  };

  const toggleInitial = (s: string) => {
    const next = initial === s ? null : s;
    setInitial(next);
    sync(states, next, terminal, edges);
  };

  const toggleTerminal = (s: string) => {
    const next = new Set(terminal);
    if (next.has(s)) next.delete(s); else next.add(s);
    setTerminal(next);
    sync(states, initial, next, edges);
  };

  const addEdge = () => {
    if (!newFrom || !newTo || newFrom === newTo) return;
    if (edges.some((e) => e.from === newFrom && e.to === newTo)) return;
    const nextEdges = [...edges, { from: newFrom, to: newTo, label: newLabel.trim() || undefined }];
    setEdges(nextEdges);
    setNewFrom(""); setNewTo(""); setNewLabel("");
    sync(states, initial, terminal, nextEdges);
  };

  const removeEdge = (i: number) => {
    const nextEdges = edges.filter((_, j) => j !== i);
    setEdges(nextEdges);
    sync(states, initial, terminal, nextEdges);
  };

  return (
    <div className="space-y-4">
      {/* Live preview */}
      {hasStates && (
        <div className="max-h-[25vh] overflow-auto">
          <StateGraphView mermaid={mermaid} />
        </div>
      )}

      <div className="grid grid-cols-2 gap-5">
        {/* States panel */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("common.states")}</h3>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {states.map((s, i) => (
              <div key={s} className="flex items-center gap-1.5 group text-sm">
                {renamingIdx === i ? (
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={confirmRename}
                    onKeyDown={(e) => { if (e.key === "Enter") confirmRename(); if (e.key === "Escape") setRenamingIdx(null); }}
                    className="flex-1 px-2 py-1 text-xs border border-primary rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50 font-mono"
                    autoFocus
                  />
                ) : (
                  <span
                    className="flex-1 px-2 py-1 text-xs font-mono rounded bg-muted/40 cursor-pointer hover:bg-muted/60 truncate"
                    onDoubleClick={() => startRename(i)}
                    title={t("common.doubleClickRename")}
                  >
                    {s}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => toggleInitial(s)}
                  className={`p-1 rounded transition-colors ${initial === s ? "text-blue-600 bg-blue-50 dark:bg-blue-950/40" : "text-muted-foreground/40 hover:text-blue-500"}`}
                  title={initial === s ? t("common.removeAsInitial") : t("common.setAsInitial")}
                >
                  <Circle className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleTerminal(s)}
                  className={`p-1 rounded transition-colors ${terminal.has(s) ? "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40" : "text-muted-foreground/40 hover:text-emerald-500"}`}
                  title={terminal.has(s) ? t("common.removeAsTerminal") : t("common.setAsTerminal")}
                >
                  <CheckCircle className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => removeState(s)}
                  className="p-1 rounded text-muted-foreground/40 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  title={t("common.removeState")}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input
              value={newState}
              onChange={(e) => setNewState(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addState(); } }}
              placeholder={t("common.newStateName")}
              className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
            />
            <Button type="button" size="sm" variant="outline" onClick={addState} disabled={!toIdentifier(newState)} className="h-7 px-2">
              <Plus className="h-3 w-3" />
            </Button>
          </div>
          <div className="flex gap-3 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1"><Circle className="h-2.5 w-2.5 text-blue-500" /> {t("common.initial")}</span>
            <span className="flex items-center gap-1"><CheckCircle className="h-2.5 w-2.5 text-emerald-500" /> {t("common.terminal")}</span>
          </div>
        </div>

        {/* Transitions panel */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("common.transitions")}</h3>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {edges.map((e, i) => (
              <div key={i} className="flex items-center gap-1.5 text-xs group">
                <span className="font-mono px-1.5 py-0.5 rounded bg-muted/40">{e.from}</span>
                <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                <span className="font-mono px-1.5 py-0.5 rounded bg-muted/40">{e.to}</span>
                {e.label && <span className="text-muted-foreground/60 truncate max-w-20">: {e.label}</span>}
                <button
                  type="button"
                  onClick={() => removeEdge(i)}
                  className="ms-auto p-1 rounded text-muted-foreground/40 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            {edges.length === 0 && (
              <p className="text-xs text-muted-foreground/50 italic py-2">{t("common.noTransitionsYet")}</p>
            )}
          </div>
          {states.length >= 2 && (
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <select
                  value={newFrom}
                  onChange={(e) => setNewFrom(e.target.value)}
                  className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
                >
                  <option value="">{t("common.from2")}</option>
                  {states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0 self-center" />
                <select
                  value={newTo}
                  onChange={(e) => setNewTo(e.target.value)}
                  className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
                >
                  <option value="">{t("common.to2")}</option>
                  {states.filter((s) => s !== newFrom).map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addEdge(); } }}
                  placeholder={t("common.labelOptional")}
                  className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                <Button type="button" size="sm" variant="outline" onClick={addEdge} disabled={!newFrom || !newTo || newFrom === newTo} className="h-7 px-2">
                  <Plus className="h-3 w-3" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Page types ─────────────────────────────────────────────────── */

interface StateMigration {
  from: string;
  to: string;
}

interface ConflictDetails {
  code: string;
  table: string;
  states: Array<{ state: string; records: number }>;
  newStates: string[];
}

/* ── Page component ─────────────────────────────────────────────── */

function NewWorkflowPage() {
  const navigate = useNavigate();
  const { kind } = useSearch({ from: "/admin/workflow-definitions/new" });
  const isState = kind === "state";
  const title = isState ? t("workflowNew.stateFlow") : t("common.workflow");

  const [entityName, setEntityName] = useState("");
  const [name, setName] = useState("");
  const [operation, setOperation] = useState("UPDATE");
  const [description, setDescription] = useState("");
  const [mermaid, setMermaid] = useState(isState ? DEFAULT_STATE_MERMAID : EMPTY_MERMAID);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [migrationConflict, setMigrationConflict] = useState<ConflictDetails | null>(null);
  const [stateMappings, setStateMappings] = useState<StateMigration[]>([]);

  const { data: entities = [], isLoading: entitiesLoading } = useRuleEntities();

  const { data: existingFlow, isFetching: checkingExisting } = useQuery({
    queryKey: ["state-flow-check", entityName],
    queryFn: () => apiClient.get<{ id: string; name: string; mermaid_code?: string } | null>(
      `/workflow-definitions/by-entity/${encodeURIComponent(entityName)}/state`,
    ),
    enabled: !!entityName,
  });

  const entityStates = existingFlow && typeof existingFlow === "object" && "mermaid_code" in existingFlow && existingFlow.mermaid_code
    ? parseMermaidStates(existingFlow.mermaid_code)
    : null;
  const hasEntityStates = !isState && entityStates !== null && entityStates.states.length > 0;

  const createMutation = useMutation({
    mutationFn: async (data: {
      name: string;
      entityName: string;
      kind: string;
      operation: string;
      description: string;
      mermaid: string;
      stateMappings?: StateMigration[];
    }) => {
      return await apiClient.post("/workflow-definitions", data);
    },
    onSuccess: () => {
      toast.success(t("workflowNew.createdSuccessfully", { title }));
      setMigrationConflict(null);
      navigate({ to: isState ? "/admin/state-flows" : "/admin/workflows-list" });
    },
    onError: (error: any) => {
      const details = error?.details as ConflictDetails | undefined;
      if (details?.code === "LIFECYCLE_STATES_IN_USE" && details.newStates) {
        setMigrationConflict(details);
        setStateMappings(
          details.states.map((s) => ({ from: s.state, to: details.newStates[0] ?? "" })),
        );
        return;
      }
      toast.error(t("workflowNew.failedToCreate", { title: title.toLowerCase(), message: error.message }));
    },
  });

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!entityName) newErrors.entityName = t("common.entityIsRequired");
    if (!name.trim()) newErrors.name = t("common.nameIsRequired");
    if (!mermaid.trim()) newErrors.mermaid = t("workflowNew.definitionIsRequired");
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    createMutation.mutate({
      name,
      entityName,
      kind: isState ? "state" : "automation",
      operation,
      description,
      mermaid,
    });
  };

  const handleMigrationSubmit = () => {
    const unmapped = stateMappings.filter((m) => !m.to);
    if (unmapped.length > 0) {
      toast.error(t("common.allStatesMustMappedTarget"));
      return;
    }
    createMutation.mutate({
      name,
      entityName,
      kind: "state",
      operation,
      description,
      mermaid,
      stateMappings,
    });
  };

  const updateMapping = (from: string, to: string) => {
    setStateMappings((prev) => prev.map((m) => (m.from === from ? { ...m, to } : m)));
  };

  const hasExistingFlow = isState && existingFlow && typeof existingFlow === "object" && "id" in existingFlow;

  return (
    <div className="min-h-screen bg-card">
      <header className="border-b-4 border-foreground bg-card">
        <div className="max-w-4xl mx-auto px-8 py-8">
          <div className="flex items-center gap-4">
            <Link to={isState ? "/admin/state-flows" : "/admin/workflows-list"}>
              <Button variant="ghost" size="sm" className="rounded-none">
                <ArrowLeft className="h-4 w-4 me-1" />
                {t("common.back")}
              </Button>
            </Link>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">
                {t("workflowNew.create", { title })}
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                {isState
                  ? t("workflowNew.defineStateMachineControlsHow")
                  : t("workflowNew.defineAutomatedProcessRunsWhen")}
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-8 py-8">
        {/* For state flows: entity selector is always at top */}
        {isState && (
          <div className="border-2 border-foreground mb-8">
            <div className="bg-muted/40 px-6 py-3 border-b-2 border-foreground">
              <h2 className="text-sm font-semibold uppercase tracking-wider">
                {t("workflowNew.selectEntity")}
              </h2>
            </div>
            <div className="p-6">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("common.entity2")}
              </Label>
              <Select value={entityName} onValueChange={(v) => { setEntityName(v); setMigrationConflict(null); }}>
                <SelectTrigger className="mt-1 border-2 border-border rounded-none max-w-md">
                  <SelectValue placeholder={t("common.selectEntity")} />
                </SelectTrigger>
                <SelectContent>
                  {entitiesLoading ? (
                    <SelectItem value="__loading" disabled>{t("common.loading")}</SelectItem>
                  ) : null}
                  {entities.map((e) => (
                    <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {checkingExisting && entityName && (
                <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> {t("workflowNew.checkingExistingFlow")}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Existing flow preview — shown when entity has a state flow already */}
        {hasExistingFlow && (
          <div className="border-2 border-blue-400 dark:border-blue-600 mb-8">
            <div className="bg-blue-50/50 dark:bg-blue-950/20 px-6 py-3 border-b-2 border-blue-400 dark:border-blue-600 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                {t("workflowNew.existingStateFlow", { name: (existingFlow as any).name })}
              </h2>
              <Button
                size="sm"
                className="rounded-none bg-blue-600 hover:bg-blue-700 text-white"
                onClick={() => navigate({ to: "/admin/workflow-definitions/$id/edit", params: { id: (existingFlow as any).id } })}
              >
                <Edit3 className="h-3.5 w-3.5 me-1.5" />
                {t("workflowNew.editFlow")}
              </Button>
            </div>
            <div className="p-6">
              <p className="text-sm text-muted-foreground mb-4">
                {t("workflowNew.entityAlreadyStateFlowDefined")}
              </p>
              {(existingFlow as any).mermaid_code && (
                <StateGraphView mermaid={(existingFlow as any).mermaid_code} />
              )}
              {!(existingFlow as any).mermaid_code && (
                <p className="text-sm text-muted-foreground italic">{t("workflowNew.noDiagramAvailableFlow")}</p>
              )}
            </div>
          </div>
        )}

        {/* Create form — only shown when no existing flow (for state kind) or always for workflows */}
        {(!isState || (entityName && !hasExistingFlow && !checkingExisting)) && (
          <>
            {/* Migration dialog */}
            {migrationConflict && (
              <div className="border-2 border-amber-500 dark:border-amber-600 mb-8 bg-amber-50/50 dark:bg-amber-950/20">
                <div className="bg-amber-100/60 dark:bg-amber-900/30 px-6 py-3 border-b-2 border-amber-500 dark:border-amber-600">
                  <h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    {t("common.stateMigrationRequired")}
                  </h2>
                </div>
                <div className="p-6">
                  <p className="text-sm text-muted-foreground mb-4">
                    {t("workflowNew.someRecordsStatesNewFlow")}
                  </p>
                  <div className="space-y-3">
                    {migrationConflict.states.map((stateInfo) => (
                      <div key={stateInfo.state} className="flex items-center gap-3">
                        <div className="flex-1">
                          <span className="text-sm font-medium">{stateInfo.state}</span>
                          <span className="text-xs text-muted-foreground ms-2">
                            ({t("common.recordCount", { count: Number(stateInfo.records) })})
                          </span>
                        </div>
                        <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                        <div className="flex-1">
                          <Select
                            value={stateMappings.find((m) => m.from === stateInfo.state)?.to ?? ""}
                            onValueChange={(v) => updateMapping(stateInfo.state, v)}
                          >
                            <SelectTrigger className="border-2 border-border rounded-none">
                              <SelectValue placeholder={t("common.mapTo")} />
                            </SelectTrigger>
                            <SelectContent>
                              {migrationConflict.newStates.map((s) => (
                                <SelectItem key={s} value={s}>{s}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-3 mt-6">
                    <Button
                      type="button"
                      onClick={handleMigrationSubmit}
                      disabled={createMutation.isPending}
                      className="bg-amber-600 hover:bg-amber-700 text-white rounded-none"
                    >
                      {createMutation.isPending ? (
                        <Loader2 className="h-4 w-4 me-2 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4 me-2" />
                      )}
                      {t("workflowNew.migrateCreate")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setMigrationConflict(null)}
                      className="rounded-none"
                    >
                      {t("common.cancel")}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit}>
              <div className="border-2 border-foreground mb-8">
                <div className="bg-muted/40 px-6 py-3 border-b-2 border-foreground">
                  <h2 className="text-sm font-semibold uppercase tracking-wider">
                    {t("workflowNew.configuration", { title })}
                  </h2>
                </div>
                <div className="p-6 space-y-6">
                  <div className="grid grid-cols-2 gap-6">
                    {/* For workflows, entity selector is inline */}
                    {!isState && (
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("common.entity2")}
                        </Label>
                        <Select value={entityName} onValueChange={(v) => {
                          setEntityName(v);
                          setMigrationConflict(null);
                          if (operation.startsWith(STATUS_TRIGGER_PREFIX)) setOperation("UPDATE");
                        }}>
                          <SelectTrigger className="mt-1 border-2 border-border rounded-none">
                            <SelectValue placeholder={t("common.selectEntity")} />
                          </SelectTrigger>
                          <SelectContent>
                            {entitiesLoading ? (
                              <SelectItem value="__loading" disabled>{t("common.loading")}</SelectItem>
                            ) : null}
                            {entities.map((e) => (
                              <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {errors.entityName && (
                          <p className="text-xs text-red-600 dark:text-red-400 mt-1">{errors.entityName}</p>
                        )}
                      </div>
                    )}

                    {isState && (
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("workflowNew.selectedEntity")}
                        </Label>
                        <p className="mt-1 px-3 py-2 border-2 border-border rounded-none bg-muted/30 text-sm">
                          {entities.find((e) => e.value === entityName)?.label ?? entityName}
                        </p>
                      </div>
                    )}

                    <div>
                      <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {t("workflowNew.name")}
                      </Label>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={
                          isState
                            ? t("workflowNew.namePlaceholderStateFlow")
                            : t("workflowNew.namePlaceholderWorkflow")
                        }
                        className="mt-1 border-2 border-border rounded-none"
                      />
                      {errors.name && (
                        <p className="text-xs text-red-600 dark:text-red-400 mt-1">{errors.name}</p>
                      )}
                    </div>
                  </div>

                  {!isState && (
                    <div className="grid grid-cols-2 gap-6">
                      <div>
                        <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("workflowNew.triggerOperation")}
                        </Label>
                        <Select
                          value={operation.startsWith(STATUS_TRIGGER_PREFIX) ? "__status__" : operation}
                          onValueChange={(v) => {
                            if (v === "__status__") {
                              const first = entityStates?.states[0];
                              setOperation(first ? `${STATUS_TRIGGER_PREFIX}${first}` : "UPDATE");
                            } else {
                              setOperation(v);
                            }
                          }}
                        >
                          <SelectTrigger className="mt-1 border-2 border-border rounded-none">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {OPERATIONS.map((op) => (
                              <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>
                            ))}
                            {hasEntityStates && (
                              <SelectItem value="__status__">{t("workflowNew.whenStatusBecomes")}</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                      {operation.startsWith(STATUS_TRIGGER_PREFIX) && hasEntityStates && (
                        <div>
                          <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("workflowNew.targetState")}
                          </Label>
                          <Select
                            value={operation.replace(STATUS_TRIGGER_PREFIX, "")}
                            onValueChange={(v) => setOperation(`${STATUS_TRIGGER_PREFIX}${v}`)}
                          >
                            <SelectTrigger className="mt-1 border-2 border-border rounded-none">
                              <SelectValue placeholder={t("workflowNew.selectState")} />
                            </SelectTrigger>
                            <SelectContent>
                              {entityStates!.states.map((s) => (
                                <SelectItem key={s} value={s}>{fmt(s)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                      {!operation.startsWith(STATUS_TRIGGER_PREFIX) && <div />}
                    </div>
                  )}

                  {/* State flow preview — shown when entity has states and creating a workflow */}
                  {hasEntityStates && (
                    <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/30 dark:bg-blue-950/20 p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <CheckCircle className="h-4 w-4 text-blue-500" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                          {t("workflowNew.entityStateFlow")}
                        </span>
                        <span className="text-xs text-muted-foreground ms-auto">
                          {t("common.statesTransitions", { states: entityStates!.states.length, transitions: entityStates!.edges.length })}
                        </span>
                      </div>
                      <StateGraphView mermaid={existingFlow!.mermaid_code!} />
                      {operation.startsWith(STATUS_TRIGGER_PREFIX) && (
                        <p className="text-xs text-muted-foreground mt-2">
                          {rich("workflowNew.workflowWillRunWhenRecord", { state: <strong className="text-foreground">{fmt(operation.replace(STATUS_TRIGGER_PREFIX, ""))}</strong> })}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("common.description")}
                    </Label>
                    <Input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={t("workflowNew.whatDoesDo")}
                      className="mt-1 border-2 border-border rounded-none"
                    />
                  </div>
                </div>
              </div>

              <div className="border-2 border-foreground mb-8">
                <div className="bg-muted/40 px-6 py-3 border-b-2 border-foreground">
                  <h2 className="text-sm font-semibold uppercase tracking-wider">
                    {isState ? t("workflowNew.stateDiagram") : t("workflowNew.processDefinition")}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    {isState
                      ? t("workflowNew.addStatesTransitionsVisuallySet")
                      : t("workflowNew.defineProcessFlowUsingMermaid")}
                  </p>
                </div>
                <div className="p-6">
                  {isState ? (
                    <InlineStateFlowEditor value={mermaid} onChange={setMermaid} />
                  ) : (
                    <Textarea
                      value={mermaid}
                      onChange={(e) => setMermaid(e.target.value)}
                      rows={12}
                      className="font-mono text-sm border-2 border-border rounded-none"
                      placeholder="flowchart TD\n  Start([Start]) --> Step1[Do something]\n  Step1 --> End([End])"
                    />
                  )}
                  {errors.mermaid && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">{errors.mermaid}</p>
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
                    {t("common.cancel")}
                  </Button>
                </Link>
                <Button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="bg-foreground text-background hover:bg-foreground/90 rounded-none px-8"
                >
                  {createMutation.isPending ? (
                    <Loader2 className="h-4 w-4 me-2 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4 me-2" />
                  )}
                  {createMutation.isPending ? t("common.creating") : t("workflowNew.create", { title })}
                </Button>
              </div>
            </form>
          </>
        )}

        {/* Prompt to select entity when none chosen yet (state flows only) */}
        {isState && !entityName && (
          <div className="border-2 border-dashed border-muted-foreground/30 p-8 text-center">
            <p className="text-sm text-muted-foreground">
              {t("workflowNew.selectEntityAboveCreateNew")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
