/**
 * Workflow Definition Detail — Jira-style automation viewer with interleaved rules.
 * When the definition is kind=state, renders a visual state graph with an editable
 * mermaid editor instead of the BPMN step view.
 */

import { operationSentenceKey, useOperationLabels } from "@/lib/operation-label";
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  ChevronRight,
  Zap,
  ArrowDown,
  ArrowRight,
  Play,
  CheckCircle,
  CheckCircle2,
  Circle,
  Code2,
  Edit3,
  Loader2,
  PlusCircle,
  RefreshCcw,
  AlertCircle,
  Save,
  ToggleLeft,
  ToggleRight,
  Trash2,
  GitBranch,
  Shield,
  Plus,
  ExternalLink,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiClient } from '@/lib/api-client';
import { LIFECYCLES_QUERY_KEY } from '@/lib/use-lifecycles';
import { rich, t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute('/admin/workflow-definitions/$id/edit')({
  component: WorkflowDefinitionDetail,
});

interface WfDef {
  id: string;
  name: string;
  entity_name: string;
  operation: string;
  bpmn_xml: string;
  description?: string;
  trigger_type?: string;
  source?: string;
  is_active: boolean;
  kind?: string;
  mermaid_code?: string;
  created_at: string;
  updated_at: string;
}

interface BpmnStep {
  id: string;
  name: string;
  nodeType: string;
  props: Record<string, string>;
}

interface TransitionGrant {
  from_state: string;
  to_state: string;
  role_name: string;
  action: string;
}

interface LinkedRule {
  id: string;
  ruleName: string;
  entityName: string;
  operation: string;
  isActive: boolean;
  jdmContent?: string;
}

/** Strip bus_ prefix, snake_case → Title Case */
function fmt(name: string): string {
  return name
    .replace(/^bus_/, '')
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Count rows in a JDM decision table stored as a JSON string */
function countRuleRows(jdmContent?: string): number {
  if (!jdmContent) return 0;
  try {
    const parsed = JSON.parse(jdmContent);
    if (Array.isArray(parsed?.rules)) return parsed.rules.length;
    if (Array.isArray(parsed?.nodes)) {
      const tableNode = parsed.nodes.find((n: any) => n.type === 'decisionTableNode');
      if (Array.isArray(tableNode?.content?.rules)) return tableNode.content.rules.length;
    }
    return 0;
  } catch {
    return 0;
  }
}

/** Parse BPMN XML string → ordered steps using sequenceFlow to sort */
function parseBpmn(xml: string): BpmnStep[] {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'text/xml');

    const flows: Record<string, string> = {};
    doc.querySelectorAll('sequenceFlow').forEach((f) => {
      const src = f.getAttribute('sourceRef') ?? '';
      const tgt = f.getAttribute('targetRef') ?? '';
      flows[src] = tgt;
    });

    const startEl = doc.querySelector('startEvent');
    const startId = startEl?.getAttribute('id') ?? 'start';

    const steps: BpmnStep[] = [];
    let cur = flows[startId];
    const visited = new Set<string>();
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const taskEl = doc.getElementById(cur) ?? doc.querySelector(`[id="${cur}"]`);
      if (!taskEl) break;
      const tag = taskEl.tagName.toLowerCase().replace(/^bpmn:/, '');
      if (tag.includes('endevent')) break;

      const props: Record<string, string> = {};
      taskEl.querySelectorAll('[name]').forEach((p) => {
        const n = p.getAttribute('name');
        const v = p.getAttribute('value');
        if (n && v !== null) props[n] = v;
      });

      steps.push({
        id: cur,
        name: taskEl.getAttribute('name') ?? cur,
        nodeType: props['nodeType'] ?? t('common.unknown'),
        props,
      });

      cur = flows[cur] ?? '';
    }
    return steps;
  } catch {
    return [];
  }
}

const NODE_META: Record<string, { icon: React.ReactNode; label: string; color: string; bg: string; border: string }> = {
  UpdateEntity: {
    icon: <RefreshCcw className="h-5 w-5" />,
    get label() {
      return t('workflowEdit.updateRecord');
    },
    color: 'text-blue-700 dark:text-blue-300',
    bg: 'bg-blue-50 dark:bg-blue-950/40',
    border: 'border-blue-200/60 dark:border-blue-800',
  },
  CreateEntity: {
    icon: <PlusCircle className="h-5 w-5" />,
    get label() {
      return t('workflowEdit.createRecord');
    },
    color: 'text-emerald-700 dark:text-emerald-300',
    bg: 'bg-emerald-50 dark:bg-emerald-950/40',
    border: 'border-emerald-200/60 dark:border-emerald-800',
  },
  Formula: {
    icon: <Code2 className="h-5 w-5" />,
    get label() {
      return t('workflowEdit.runFormula');
    },
    color: 'text-purple-700 dark:text-purple-300',
    bg: 'bg-purple-50 dark:bg-purple-950/40',
    border: 'border-purple-200/60 dark:border-purple-800',
  },
  Unknown: {
    icon: <AlertCircle className="h-5 w-5" />,
    get label() {
      return t('workflowEdit.step');
    },
    color: 'text-muted-foreground',
    bg: 'bg-muted/40',
    border: 'border-border',
  },
};

/* ── State Graph helpers ─────────────────────────────────────────── */

interface StateEdge { from: string; to: string; label?: string; }

function parseMermaidStates(mermaid: string): {
  states: string[]; initial: string | null; terminal: string[]; edges: StateEdge[];
} {
  const states = new Set<string>();
  const edges: StateEdge[] = [];
  const terminal = new Set<string>();
  let initial: string | null = null;
  for (const line of mermaid.split('\n')) {
    const m = line.trim().match(/^(\[\*\]|[\w]+)\s*-->\s*(\[\*\]|[\w]+)(?:\s*:\s*(.+))?$/);
    if (!m) continue;
    const [, from, to, label] = m;
    if (from === '[*]' && to !== '[*]') { initial = to!; states.add(to!); }
    else if (to === '[*]' && from !== '[*]') { terminal.add(from!); states.add(from!); }
    else if (from !== '[*]' && to !== '[*]') { states.add(from!); states.add(to!); edges.push({ from: from!, to: to!, label: label?.trim() }); }
  }
  return { states: Array.from(states), initial, terminal: Array.from(terminal), edges };
}

function StateGraphView({ mermaid, onEdit }: { mermaid: string; onEdit?: () => void }) {
  const parsed = parseMermaidStates(mermaid);
  const stateOrder = [...parsed.states];

  const nodeW = 130, nodeH = 36, gapX = 30, gapY = 14;
  const cols = Math.min(stateOrder.length, 5);
  const rows = Math.ceil(stateOrder.length / cols);
  const svgW = cols * (nodeW + gapX) + gapX;
  const svgH = rows * (nodeH + gapY * 2) + gapY * 2 + 36;

  const pos = (i: number) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const x = gapX + col * (nodeW + gapX);
    const y = gapY * 2 + row * (nodeH + gapY * 2);
    return { x, y };
  };

  const statePos: Record<string, { x: number; y: number }> = {};
  stateOrder.forEach((s, i) => { statePos[s] = pos(i); });

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          {t('workflowEdit.stateGraph')}
        </h2>
        {onEdit && (
          <Button variant="outline" size="sm" onClick={onEdit} className="gap-1.5">
            <Edit3 className="h-3.5 w-3.5" /> {t('workflowEdit.editDiagram')}
          </Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <svg width={svgW} height={svgH} className="mx-auto">
          <defs>
            <marker id="arrow" viewBox="0 0 10 7" refX="10" refY="3.5" markerWidth="8" markerHeight="6" orient="auto">
              <polygon points="0 0, 10 3.5, 0 7" className="fill-muted-foreground/60" />
            </marker>
          </defs>
          {/* Edges */}
          {parsed.edges.map((edge, i) => {
            const from = statePos[edge.from];
            const to = statePos[edge.to];
            if (!from || !to) return null;
            const x1 = from.x + nodeW / 2;
            const y1 = from.y + nodeH;
            const x2 = to.x + nodeW / 2;
            const y2 = to.y;
            const sameRow = Math.abs(from.y - to.y) < 10;
            if (sameRow) {
              const fromRight = from.x < to.x;
              const sx = fromRight ? from.x + nodeW : from.x;
              const sy = from.y + nodeH / 2;
              const ex = fromRight ? to.x : to.x + nodeW;
              const ey = to.y + nodeH / 2;
              return (
                <g key={i}>
                  <line x1={sx} y1={sy} x2={ex} y2={ey} className="stroke-muted-foreground/40" strokeWidth={2} markerEnd="url(#arrow)" />
                  {edge.label && (
                    <text x={(sx + ex) / 2} y={sy - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">{edge.label}</text>
                  )}
                </g>
              );
            }
            const midY = (y1 + y2) / 2;
            return (
              <g key={i}>
                <path d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`} fill="none" className="stroke-muted-foreground/40" strokeWidth={2} markerEnd="url(#arrow)" />
                {edge.label && (
                  <text x={(x1 + x2) / 2} y={midY - 4} textAnchor="middle" className="fill-muted-foreground text-[10px]">{edge.label}</text>
                )}
              </g>
            );
          })}
          {/* Initial arrow */}
          {parsed.initial && statePos[parsed.initial] && (() => {
            const p = statePos[parsed.initial!]!;
            return (
              <g>
                <circle cx={p.x + nodeW / 2} cy={p.y - 16} r={6} className="fill-blue-500" />
                <line x1={p.x + nodeW / 2} y1={p.y - 10} x2={p.x + nodeW / 2} y2={p.y} className="stroke-blue-500" strokeWidth={2} markerEnd="url(#arrow)" />
              </g>
            );
          })()}
          {/* Terminal arrows */}
          {parsed.terminal.map((t) => {
            const p = statePos[t];
            if (!p) return null;
            const cx = p.x + nodeW / 2;
            const cy = p.y + nodeH + 20;
            return (
              <g key={`term-${t}`}>
                <line x1={cx} y1={p.y + nodeH} x2={cx} y2={cy - 8} className="stroke-emerald-500" strokeWidth={2} markerEnd="url(#arrow)" />
                <circle cx={cx} cy={cy} r={8} className="fill-none stroke-emerald-500" strokeWidth={2} />
                <circle cx={cx} cy={cy} r={4} className="fill-emerald-500" />
              </g>
            );
          })}
          {/* State nodes */}
          {stateOrder.map((state, i) => {
            const { x, y } = pos(i);
            const isInit = state === parsed.initial;
            const isTerm = parsed.terminal.includes(state);
            const fill = isInit ? 'fill-blue-50 dark:fill-blue-950' : isTerm ? 'fill-emerald-50 dark:fill-emerald-950' : 'fill-card';
            const stroke = isInit ? 'stroke-blue-400' : isTerm ? 'stroke-emerald-400' : 'stroke-border';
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
        <span className="flex items-center gap-1"><Circle className="h-2.5 w-2.5 fill-blue-500 text-blue-500" /> {t('common.initial')}</span>
        <span className="flex items-center gap-1"><CheckCircle className="h-2.5 w-2.5 text-emerald-500" /> {t('common.terminal')}</span>
        <span className="ms-auto text-muted-foreground/60">{t('common.statesTransitions', { states: parsed.states.length, transitions: parsed.edges.length })}</span>
      </div>
    </div>
  );
}

function buildMermaid(
  states: string[], initial: string | null, terminal: Set<string>, edges: StateEdge[],
): string {
  const lines = ['stateDiagram-v2'];
  if (initial) lines.push(`  [*] --> ${initial}`);
  for (const e of edges) {
    lines.push(e.label ? `  ${e.from} --> ${e.to} : ${e.label}` : `  ${e.from} --> ${e.to}`);
  }
  for (const t of terminal) lines.push(`  ${t} --> [*]`);
  return lines.join('\n');
}

function toIdentifier(name: string): string {
  return name.trim().replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '').replace(/^_+|_+$/g, '');
}

function StateFlowEditor({ value, onSave, onCancel, saving }: {
  value: string; onSave: (code: string) => void; onCancel: () => void; saving: boolean;
}) {
  const parsed = parseMermaidStates(value);
  const [states, setStates] = useState<string[]>(parsed.states.length > 0 ? parsed.states : []);
  const [initial, setInitial] = useState<string | null>(parsed.initial);
  const [terminal, setTerminal] = useState<Set<string>>(new Set(parsed.terminal));
  const [edges, setEdges] = useState<StateEdge[]>(parsed.edges);
  const [newState, setNewState] = useState('');
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [newFrom, setNewFrom] = useState('');
  const [newTo, setNewTo] = useState('');
  const [newLabel, setNewLabel] = useState('');

  const mermaid = buildMermaid(states, initial, terminal, edges);
  const hasStates = states.length > 0;

  const addState = () => {
    const id = toIdentifier(newState);
    if (!id || states.includes(id)) return;
    const next = [...states, id];
    setStates(next);
    if (!initial) setInitial(id);
    setNewState('');
  };

  const removeState = (s: string) => {
    setStates((prev) => prev.filter((x) => x !== s));
    setEdges((prev) => prev.filter((e) => e.from !== s && e.to !== s));
    if (initial === s) setInitial(null);
    setTerminal((prev) => { const n = new Set(prev); n.delete(s); return n; });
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
    setStates((prev) => prev.map((s, i) => i === renamingIdx ? id : s));
    setEdges((prev) => prev.map((e) => ({
      from: e.from === oldName ? id : e.from,
      to: e.to === oldName ? id : e.to,
      label: e.label,
    })));
    if (initial === oldName) setInitial(id);
    setTerminal((prev) => {
      if (!prev.has(oldName)) return prev;
      const n = new Set(prev); n.delete(oldName); n.add(id); return n;
    });
    setRenamingIdx(null);
  };

  const toggleInitial = (s: string) => setInitial(initial === s ? null : s);
  const toggleTerminal = (s: string) => setTerminal((prev) => {
    const n = new Set(prev); if (n.has(s)) n.delete(s); else n.add(s); return n;
  });

  const addEdge = () => {
    if (!newFrom || !newTo || newFrom === newTo) return;
    if (edges.some((e) => e.from === newFrom && e.to === newTo)) return;
    setEdges((prev) => [...prev, { from: newFrom, to: newTo, label: newLabel.trim() || undefined }]);
    setNewFrom(''); setNewTo(''); setNewLabel('');
  };

  const removeEdge = (i: number) => setEdges((prev) => prev.filter((_, j) => j !== i));

  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-lg border-2 border-primary/30 bg-card p-5">
      <div className="flex items-center justify-between shrink-0 pb-3">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-muted-foreground">{t('workflowEdit.editStateDiagram')}</h2>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}><X className="h-3.5 w-3.5 me-1" /> {t('common.cancel')}</Button>
          <Button size="sm" onClick={() => onSave(mermaid)} disabled={saving || !hasStates} className="gap-1.5">
            <Save className="h-3.5 w-3.5" /> {t('common.save')}
          </Button>
        </div>
      </div>

      {/* Live preview — constrained height */}
      {hasStates && (
        <div className="shrink-0 max-h-[20vh] overflow-auto border-b border-border pb-3 mb-3">
          <StateGraphView mermaid={mermaid} />
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-2 gap-5 overflow-auto">
        {/* States panel */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('common.states')}</h3>
          <div className="space-y-1.5 overflow-y-auto">
            {states.map((s, i) => (
              <div key={s} className="flex items-center gap-1.5 group text-sm">
                {renamingIdx === i ? (
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={confirmRename}
                    onKeyDown={(e) => { if (e.key === 'Enter') confirmRename(); if (e.key === 'Escape') setRenamingIdx(null); }}
                    className="flex-1 px-2 py-1 text-xs border border-primary rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50 font-mono"
                    autoFocus
                  />
                ) : (
                  <span
                    className="flex-1 px-2 py-1 text-xs font-mono rounded bg-muted/40 cursor-pointer hover:bg-muted/60 truncate"
                    onDoubleClick={() => startRename(i)}
                    title={t('common.doubleClickRename')}
                  >
                    {s}
                  </span>
                )}
                <button
                  onClick={() => toggleInitial(s)}
                  className={`p-1 rounded transition-colors ${initial === s ? 'text-blue-600 bg-blue-50 dark:bg-blue-950/40' : 'text-muted-foreground/40 hover:text-blue-500'}`}
                  title={initial === s ? t('common.removeAsInitial') : t('common.setAsInitial')}
                >
                  <Circle className="h-3 w-3" />
                </button>
                <button
                  onClick={() => toggleTerminal(s)}
                  className={`p-1 rounded transition-colors ${terminal.has(s) ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40' : 'text-muted-foreground/40 hover:text-emerald-500'}`}
                  title={terminal.has(s) ? t('common.removeAsTerminal') : t('common.setAsTerminal')}
                >
                  <CheckCircle className="h-3 w-3" />
                </button>
                <button
                  onClick={() => removeState(s)}
                  className="p-1 rounded text-muted-foreground/40 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  title={t('common.removeState')}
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
              onKeyDown={(e) => { if (e.key === 'Enter') addState(); }}
              placeholder={t('common.newStateName')}
              className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
            />
            <Button size="sm" variant="outline" onClick={addState} disabled={!toIdentifier(newState)} className="h-7 px-2">
              <Plus className="h-3 w-3" />
            </Button>
          </div>
          <div className="flex gap-3 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1"><Circle className="h-2.5 w-2.5 text-blue-500" /> {t('common.initial')}</span>
            <span className="flex items-center gap-1"><CheckCircle className="h-2.5 w-2.5 text-emerald-500" /> {t('common.terminal')}</span>
          </div>
        </div>

        {/* Transitions panel */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('common.transitions')}</h3>
          <div className="space-y-1.5 overflow-y-auto">
            {edges.map((e, i) => (
              <div key={i} className="flex items-center gap-1.5 text-xs group">
                <span className="font-mono px-1.5 py-0.5 rounded bg-muted/40">{e.from}</span>
                <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                <span className="font-mono px-1.5 py-0.5 rounded bg-muted/40">{e.to}</span>
                {e.label && <span className="text-muted-foreground/60 truncate max-w-20">: {e.label}</span>}
                <button
                  onClick={() => removeEdge(i)}
                  className="ms-auto p-1 rounded text-muted-foreground/40 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            {edges.length === 0 && (
              <p className="text-xs text-muted-foreground/50 italic py-2">{t('common.noTransitionsYet')}</p>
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
                  <option value="">{t('common.from2')}</option>
                  {states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0 self-center" />
                <select
                  value={newTo}
                  onChange={(e) => setNewTo(e.target.value)}
                  className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
                >
                  <option value="">{t('common.to2')}</option>
                  {states.filter((s) => s !== newFrom).map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addEdge(); }}
                  placeholder={t('common.labelOptional')}
                  className="flex-1 px-2 py-1.5 text-xs border border-border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                <Button size="sm" variant="outline" onClick={addEdge} disabled={!newFrom || !newTo || newFrom === newTo} className="h-7 px-2">
                  <Plus className="h-3 w-3 me-1" /> {t('common.add')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StateFlowTransitionsTable({
  edges,
  grants,
  allRoles,
  onSaveGrants,
  saving,
  readOnly,
}: {
  edges: StateEdge[];
  grants: TransitionGrant[];
  allRoles: Array<{ name: string }>;
  onSaveGrants: (payload: Array<{ from: string; to: string; roles: string[] }>) => void;
  saving: boolean;
  readOnly?: boolean;
}) {
  const [editingRow, setEditingRow] = useState<number | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);

  if (edges.length === 0) return null;

  const rolesForEdge = (from: string, to: string) =>
    grants.filter((g) => g.from_state === from && g.to_state === to).map((g) => g.role_name);

  const startEditing = (index: number, from: string, to: string) => {
    setEditingRow(index);
    setSelectedRoles(rolesForEdge(from, to));
  };

  const cancelEditing = () => { setEditingRow(null); setSelectedRoles([]); };

  const saveRoles = (from: string, to: string) => {
    const existing = edges.map((e) => ({
      from: e.from,
      to: e.to,
      roles: e.from === from && e.to === to ? selectedRoles : rolesForEdge(e.from, e.to),
    }));
    onSaveGrants(existing.filter((g) => g.roles.length > 0));
    setEditingRow(null);
    setSelectedRoles([]);
  };

  const toggleRole = (role: string) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3">
        {t('workflowEdit.transitionsRolePermissions')}
      </h2>
      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40">
            <tr>
              <th className="text-start px-3 py-2 font-medium text-muted-foreground text-xs">{t('common.from')}</th>
              <th className="px-2 py-2" />
              <th className="text-start px-3 py-2 font-medium text-muted-foreground text-xs">{t('common.to')}</th>
              <th className="text-start px-3 py-2 font-medium text-muted-foreground text-xs">{t('workflowEdit.event')}</th>
              <th className="text-start px-3 py-2 font-medium text-muted-foreground text-xs">{t('workflowEdit.allowedRoles')}</th>
              {!readOnly && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody className="divide-y">
            {edges.map((edge, i) => {
              const edgeRoles = rolesForEdge(edge.from, edge.to);
              const isEditing = editingRow === i;
              return (
                <tr key={i} className="hover:bg-muted/40">
                  <td className="px-3 py-1.5 font-medium text-sm">{fmt(edge.from)}</td>
                  <td className="px-1 py-1.5 text-muted-foreground"><ArrowRight className="h-3.5 w-3.5" /></td>
                  <td className="px-3 py-1.5 font-medium text-sm">{fmt(edge.to)}</td>
                  <td className="px-3 py-1.5 text-muted-foreground text-xs">{edge.label ?? '—'}</td>
                  <td className="px-3 py-1.5">
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {allRoles.map((role) => (
                            <button
                              key={role.name}
                              type="button"
                              onClick={() => toggleRole(role.name)}
                              className={`text-xs px-2 py-1 rounded-md border transition-colors ${
                                selectedRoles.includes(role.name)
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-muted/40 text-muted-foreground border-border hover:border-primary/50'
                              }`}
                            >
                              {role.name}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-1.5">
                          <Button size="sm" variant="default" onClick={() => saveRoles(edge.from, edge.to)} disabled={saving} className="h-6 text-xs px-2">
                            <Save className="h-3 w-3 me-1" /> {t('common.save')}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={cancelEditing} className="h-6 text-xs px-2">
                            {t('common.cancel')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {edgeRoles.length === 0 ? (
                          <span className="text-xs text-muted-foreground/60 italic">{t('workflowEdit.allRoles')}</span>
                        ) : (
                          edgeRoles.map((role) => (
                            <span key={role} className="inline-flex items-center text-xs px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800">
                              <Shield className="h-2.5 w-2.5 me-0.5" />{role}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </td>
                  {!readOnly && (
                    <td className="px-3 py-1.5 text-end">
                      {!isEditing && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => startEditing(i, edge.from, edge.to)}
                          className="h-7 w-7 p-0"
                          title={t('workflowEdit.setAllowedRoles')}
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground/60 mt-2">
        {t('workflowEdit.transitionsNoSpecificRolesOpen')}
      </p>
    </div>
  );
}

/** Connector between items. Shows a "+Rule" insertion button on hover. */
function StepConnector({ onAddRule }: { onAddRule?: () => void }) {
  return (
    <div className="group flex justify-center py-1 relative">
      <div className="flex flex-col items-center gap-0.5">
        <div className="w-px h-3 bg-border" />
        <ArrowDown className="h-4 w-4 text-muted-foreground/70" />
        <div className="w-px h-3 bg-border" />
      </div>
      {onAddRule && (
        <button
          onClick={onAddRule}
          className="absolute top-1/2 -translate-y-1/2 left-1/2 ms-6 opacity-0 group-hover:opacity-100 transition-opacity
                     flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/40
                     border border-amber-200/60 dark:border-amber-800 rounded-full px-2 py-0.5 font-medium"
          title={t('workflowEdit.insertRuleCheckHere')}
        >
          <Plus className="h-3 w-3" />
          {t('workflowEdit.addRule')}
        </button>
      )}
    </div>
  );
}

/** Rule gate card — amber, links to the rule editor */
function RuleGateCard({ rule }: { rule: LinkedRule }) {
  const operations = useOperationLabels();
  const rowCount = countRuleRows(rule.jdmContent);
  // "Fee Invoice validation" now; "bus_fee_invoice_validation" in older databases.
  const isValidation = /[_ ]validation$/i.test(rule.ruleName);

  return (
    <Link to="/admin/rules/$id/edit" params={{ id: rule.id }}>
      <div className="border-2 border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 rounded-lg p-4 hover:bg-amber-100 dark:hover:bg-amber-900/40 hover:border-amber-400 transition-colors cursor-pointer group">
        <div className="flex items-start gap-3">
          <div className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center border-2 border-amber-300 dark:border-amber-800 bg-card text-amber-700 dark:text-amber-300">
            <Shield className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-semibold text-sm">
              <span>{isValidation ? t('workflowEdit.validationCheck') : t('workflowEdit.ruleGate')}</span>
              <Badge className="text-[10px] px-1.5 py-0 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800">
                {operations.name(rule.operation, rule.entityName)}
              </Badge>
              {!rule.isActive && (
                <Badge className="text-[10px] px-1.5 py-0 bg-muted text-muted-foreground border-border">
                  {t('common.inactive')}
                </Badge>
              )}
            </div>
            <div className="text-foreground font-medium mt-0.5 flex items-center gap-1.5">
              {rule.ruleName}
              <ExternalLink className="h-3 w-3 text-muted-foreground/70 group-hover:text-amber-600 transition-colors" />
            </div>
            {rowCount > 0 && (
              <div className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                {t("workflowEdit.conditions", { count: rowCount })}
              </div>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}

function StepCard({ step, index }: { step: BpmnStep; index: number }) {
  const meta = NODE_META[step.nodeType] ?? NODE_META['Unknown']!;

  const renderDetail = () => {
    if (step.nodeType === 'UpdateEntity') {
      return (
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
          {step.props['targetEntity'] && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('workflowEdit.targetEntity')}</span>
              <span className="font-medium text-foreground">{fmt(step.props['targetEntity'])}</span>
            </div>
          )}
          {step.props['updateField'] && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('common.field')}</span>
              <code className="font-mono text-foreground">{step.props['updateField']}</code>
            </div>
          )}
          {step.props['updateValue'] !== undefined && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('workflowEdit.setValueTo')}</span>
              <span className="font-semibold text-blue-700 dark:text-blue-300">"{step.props['updateValue']}"</span>
            </div>
          )}
          {step.props['targetId'] && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('common.recordId')}</span>
              <code className="text-xs text-muted-foreground font-mono">{step.props['targetId']}</code>
            </div>
          )}
        </div>
      );
    }
    if (step.nodeType === 'CreateEntity') {
      let createData: Record<string, unknown> = {};
      try { createData = JSON.parse(step.props['createData'] ?? '{}'); } catch { /* ignore */ }
      return (
        <div className="mt-3 text-sm">
          {step.props['targetEntity'] && (
            <div className="mb-2">
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('workflowEdit.createIn')}</span>
              <span className="font-medium text-foreground">{fmt(step.props['targetEntity'])}</span>
            </div>
          )}
          {Object.keys(createData).length > 0 && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-1">{t('workflowEdit.withFields')}</span>
              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
                {Object.entries(createData).map(([k, v]) => (
                  <div key={k}>
                    <code className="text-xs text-muted-foreground">{k}</code>
                    <span className="text-xs text-muted-foreground/70"> = </span>
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">"{String(v)}"</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }
    if (step.nodeType === 'Formula') {
      return (
        <div className="mt-3 text-sm">
          {step.props['expression'] && (
            <div className="mb-2">
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-1">{t('workflowEdit.expression')}</span>
              <code className="block bg-card border border-purple-200/60 dark:border-purple-800 px-3 py-2 rounded text-xs font-mono text-purple-800 dark:text-purple-300">
                {step.props['expression']}
              </code>
            </div>
          )}
          {step.props['outputVar'] && (
            <div>
              <span className="text-xs uppercase tracking-widest text-muted-foreground/70 block mb-0.5">{t('workflowEdit.outputVariable')}</span>
              <code className="text-xs text-purple-700 dark:text-purple-300 font-mono">{step.props['outputVar']}</code>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <div className={`border-2 ${meta.border} ${meta.bg} rounded-lg p-4`}>
      <div className="flex items-start gap-3">
        <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center border-2 ${meta.border} bg-card ${meta.color}`}>
          {index + 1}
        </div>
        <div className="flex-1 min-w-0">
          <div className={`flex items-center gap-2 ${meta.color} font-semibold text-sm`}>
            {meta.icon}
            <span>{meta.label}</span>
          </div>
          <div className="text-foreground font-medium mt-0.5">{step.name}</div>
          {renderDetail()}
        </div>
      </div>
    </div>
  );
}

function WorkflowDefinitionDetail() {
  const operations = useOperationLabels();
  const { data: ruleEntities } = useRuleEntities();
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editingDiagram, setEditingDiagram] = useState(false);
  const [migrationConflict, setMigrationConflict] = useState<{
    code: string;
    table: string;
    states: Array<{ state: string; records: number }>;
    newStates: string[];
  } | null>(null);
  const [stateMappings, setStateMappings] = useState<Array<{ from: string; to: string }>>([]);
  const [pendingMermaid, setPendingMermaid] = useState<string | null>(null);

  const { data: wf, isLoading, error } = useQuery<WfDef>({
    queryKey: ['workflow-definition', id],
    queryFn: () => apiClient.get<WfDef>(`/workflow-definitions/${id}`),
  });

  const isStateFlow = wf?.kind === 'state';
  const backPath = isStateFlow ? '/admin/state-flows' : '/admin/workflow-definitions';
  const backLabel = isStateFlow ? t('common.stateFlows') : t('common.workflows');

  const { data: runsData } = useQuery<any>({
    queryKey: ['workflow-runs', id],
    queryFn: () =>
      apiClient
        .get<any>(`/api/workflows/runs?limit=5`)
        .then((r: any) =>
          (Array.isArray(r) ? r : r?.items ?? []).filter(
            (run: any) => run.workflow_name === wf?.name
          )
        ),
    enabled: !!wf && !isStateFlow,
  });

  const { data: linkedRules = [] } = useQuery<LinkedRule[]>({
    queryKey: ['linked-rules', wf?.entity_name, wf?.operation],
    queryFn: async () => {
      const data = await apiClient.get<any>(`/rules?entityName=${wf!.entity_name}`);
      const all: any[] = Array.isArray(data) ? data : data?.items ?? data?.data ?? [];
      return all.filter(
        (r: any) => r.operation === wf!.operation || r.operation === 'ALL'
      ) as LinkedRule[];
    },
    enabled: !!wf && !isStateFlow,
  });

  // A status flow switched on or off, redrawn or deleted changes which action
  // buttons every record of its table offers, so the lifecycles the record
  // forms read are refetched too.
  const refreshLifecycles = () => {
    if (isStateFlow) queryClient.invalidateQueries({ queryKey: LIFECYCLES_QUERY_KEY });
  };

  // The API has no PATCH here and reads `isActive`: PUT is the one update route.
  const toggleMutation = useMutation({
    mutationFn: () =>
      apiClient.put(`/workflow-definitions/${id}`, { isActive: !wf?.is_active }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflow-definition', id] });
      refreshLifecycles();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.delete(`/workflow-definitions/${id}`),
    onSuccess: () => {
      refreshLifecycles();
      navigate({ to: backPath as any });
    },
  });

  const { data: grants = [] } = useQuery<TransitionGrant[]>({
    queryKey: ['flow-grants', id],
    queryFn: () => apiClient.get<TransitionGrant[]>(`/workflow-definitions/${id}/grants`),
    enabled: !!wf && isStateFlow,
  });

  const { data: allRoles = [] } = useQuery<Array<{ name: string }>>({
    queryKey: ['sys-roles'],
    queryFn: async () => {
      const res = await apiClient.get<any>('/sys/roles');
      const rows: any[] = Array.isArray(res) ? res : res?.data ?? res?.items ?? [];
      return rows.filter((r: any) => r.is_active !== false).map((r: any) => ({ name: r.name }));
    },
    enabled: !!wf && isStateFlow,
  });

  const saveGrantsMutation = useMutation({
    mutationFn: (payload: Array<{ from: string; to: string; roles: string[] }>) =>
      apiClient.put(`/workflow-definitions/${id}/grants`, { grants: payload }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['flow-grants', id] }),
  });

  const saveMermaidMutation = useMutation({
    mutationFn: (payload: { mermaid: string; stateMappings?: Array<{ from: string; to: string }> }) =>
      apiClient.put(`/workflow-definitions/${id}`, { ...wf, mermaid: payload.mermaid, stateMappings: payload.stateMappings }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflow-definition', id] });
      refreshLifecycles();
      setEditingDiagram(false);
      setMigrationConflict(null);
      setPendingMermaid(null);
      toast.success(t('workflowEdit.stateFlowSaved'));
    },
    onError: (error: any) => {
      const details = error?.details;
      if (details?.code === 'LIFECYCLE_STATES_IN_USE' && details.newStates) {
        setMigrationConflict(details);
        setStateMappings(
          details.states.map((s: any) => ({ from: s.state, to: details.newStates[0] ?? '' })),
        );
        return;
      }
      toast.error(t('workflowEdit.failedToSave', { message: error.message }));
    },
  });

  if (isLoading) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center text-muted-foreground/70 animate-pulse">
        {t('workflowEdit.loadingAutomation')}
      </div>
    );
  }

  if (error || !wf) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center">
        <AlertCircle className="h-10 w-10 text-red-400 mx-auto mb-3" />
        <p className="text-muted-foreground">{t('workflowEdit.definitionNotFound')}</p>
        <Link to="/admin/workflow-definitions" className="text-teal-600 dark:text-teal-400 underline text-sm mt-2 inline-block">
          {t('workflowEdit.back')}
        </Link>
      </div>
    );
  }

  const entityName = ruleEntityLabel(ruleEntities, wf.entity_name);
  const steps = parseBpmn(wf.bpmn_xml);
  const recentRuns: any[] = runsData ?? [];

  const opColor =
    wf.operation === 'CREATE'
      ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300 border-teal-300 dark:border-teal-800'
      : wf.operation === 'UPDATE'
      ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
      : 'bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800';

  const handleAddRule = () => {
    navigate({ to: '/admin/rules/new' });
  };

  return (
    <div className="flex flex-col bg-muted/40 -m-6 h-[calc(100%+3rem)] overflow-hidden">
      {/* Header */}
      <div className="bg-card border-b border-border shrink-0">
        <div className="px-6 pt-5 pb-4">
          <nav className="flex items-center gap-1 text-sm text-muted-foreground mb-3">
            <Link to="/dashboard" className="hover:underline">{t('common.dashboard')}</Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <Link to={backPath as any} className="hover:underline">{backLabel}</Link>
            <ChevronRight className="h-3.5 w-3.5" />
            <span className="text-foreground font-medium truncate max-w-xs">{wf.name}</span>
          </nav>

          <div className="flex items-start justify-between gap-4">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-3 mb-1">
                <GitBranch className="h-5 w-5 text-muted-foreground shrink-0" />
                <h1 className="text-2xl font-bold text-foreground truncate">{wf.name}</h1>
                {wf.is_active ? (
                  <Badge className="bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 border-green-300 dark:border-green-800 shrink-0">{t('common.active')}</Badge>
                ) : (
                  <Badge className="bg-muted text-muted-foreground shrink-0">{t('common.inactive')}</Badge>
                )}
                {wf.source === 'model' && (
                  <Badge variant="outline" className="border-indigo-200/60 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs shrink-0">{t('workflowEdit.fromModel')}</Badge>
                )}
              </div>
              {wf.description && (
                <p className="text-muted-foreground text-sm ms-8">{operations.summary(wf)}</p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => toggleMutation.mutate()}
                disabled={toggleMutation.isPending || wf.source === 'model'}
                className="gap-1.5"
              >
                {wf.is_active
                  ? <><ToggleRight className="h-4 w-4 text-green-600 dark:text-green-400" /> {t('workflowEdit.disable')}</>
                  : <><ToggleLeft className="h-4 w-4 text-muted-foreground/70" /> {t('workflowEdit.enable')}</>
                }
              </Button>
              {wf.source !== 'model' && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-500 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 gap-1.5"
                  onClick={() => { if (confirm(t('workflowEdit.delete', { name: wf.name }))) deleteMutation.mutate(); }}
                >
                  <Trash2 className="h-4 w-4" /> {t('common.delete')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Full-width editor when editing a state flow diagram */}
      {isStateFlow && editingDiagram && (
        <div className="flex-1 min-h-0 px-6 py-3 w-full flex flex-col">
          <StateFlowEditor
            value={wf.mermaid_code ?? ''}
            onSave={(code) => { setPendingMermaid(code); saveMermaidMutation.mutate({ mermaid: code }); }}
            onCancel={() => setEditingDiagram(false)}
            saving={saveMermaidMutation.isPending}
          />
        </div>
      )}

      {/* State migration dialog — shown when saving a flow that removes states with records */}
      {migrationConflict && (
        <div className="mx-6 mt-3 border-2 border-amber-500 dark:border-amber-600 bg-amber-50/50 dark:bg-amber-950/20">
          <div className="bg-amber-100/60 dark:bg-amber-900/30 px-6 py-3 border-b-2 border-amber-500 dark:border-amber-600">
            <h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              {t('common.stateMigrationRequired')}
            </h2>
          </div>
          <div className="p-6">
            <p className="text-sm text-muted-foreground mb-4">
              {t('workflowEdit.recordsStillExistStatesFlow')}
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
                      value={stateMappings.find((m) => m.from === stateInfo.state)?.to ?? ''}
                      onValueChange={(v) =>
                        setStateMappings((prev) =>
                          prev.map((m) => (m.from === stateInfo.state ? { ...m, to: v } : m)),
                        )
                      }
                    >
                      <SelectTrigger className="border-2 border-border rounded-none">
                        <SelectValue placeholder={t('common.mapTo')} />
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
                onClick={() => {
                  const unmapped = stateMappings.filter((m) => !m.to);
                  if (unmapped.length > 0) {
                    toast.error(t('common.allStatesMustMappedTarget'));
                    return;
                  }
                  if (pendingMermaid) {
                    saveMermaidMutation.mutate({ mermaid: pendingMermaid, stateMappings });
                  }
                }}
                disabled={saveMermaidMutation.isPending}
                className="bg-amber-600 hover:bg-amber-700 text-white rounded-none"
              >
                {saveMermaidMutation.isPending ? (
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                ) : (
                  <Save className="h-4 w-4 me-2" />
                )}
                {t('workflowEdit.migrateSave')}
              </Button>
              <Button
                variant="outline"
                onClick={() => { setMigrationConflict(null); setPendingMermaid(null); }}
                className="rounded-none"
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className={`flex-1 min-h-0 overflow-hidden flex px-6 py-4 gap-6 ${isStateFlow && editingDiagram ? 'hidden' : ''}`}>
        {/* Left: state graph (state flows) or automation flow (workflows) */}
        <div className="flex-1 overflow-y-auto space-y-0">

          {isStateFlow ? (
            <div className="space-y-6">
              <StateGraphView
                mermaid={wf.mermaid_code ?? ''}
                onEdit={wf.source !== 'model' ? () => setEditingDiagram(true) : undefined}
              />
              <StateFlowTransitionsTable
                edges={parseMermaidStates(wf.mermaid_code ?? '').edges}
                grants={grants}
                allRoles={allRoles}
                onSaveGrants={(payload) => saveGrantsMutation.mutate(payload)}
                saving={saveGrantsMutation.isPending}
                readOnly={wf.source === 'model'}
              />
            </div>
          ) : (
          <>
          {/* TRIGGER */}
          <div className="border-2 border-foreground bg-foreground text-background rounded-lg p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground/70 mb-2">
              <Zap className="h-3.5 w-3.5 text-yellow-400" />
              {t('common.trigger')}
            </div>
            <div className="flex items-center gap-3">
              <Play className="h-5 w-5 text-yellow-400 shrink-0" />
              <div>
                <div className="font-semibold text-background text-base">
                  {rich(operationSentenceKey(wf.operation), {
                    entity: <span className="text-yellow-300">{entityName}</span>,
                    status: (
                      <span className={`inline px-1.5 py-0.5 rounded text-xs font-bold ${opColor}`}>
                        {operations.status(wf.operation, wf.entity_name)}
                      </span>
                    ),
                  })}
                </div>
                <div className="text-xs text-muted-foreground/70 mt-0.5">
                  {wf.trigger_type === 'rule' ? t('workflowEdit.runsWhenTriggeredRule') : t('workflowEdit.runsAutomaticallyEveryMatchingWrite')}
                </div>
              </div>
            </div>
          </div>

          {/* RULE GATES — shown before the first step */}
          <StepConnector onAddRule={handleAddRule} />

          {linkedRules.length > 0 && (
            <div className="border border-amber-200/60 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/40 rounded-lg p-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400 mb-3">
                <Shield className="h-3.5 w-3.5" />
                {t('workflowEdit.ruleGatesFor', { entity: entityName, operation: operations.name(wf.operation, wf.entity_name) })}
                <Link
                  to="/admin/rules"
                  className="ms-auto text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 hover:underline normal-case tracking-normal font-normal"
                >
                  {t('workflowEdit.viewAllRules')}
                </Link>
              </div>
              <div className="space-y-2">
                {linkedRules.map((rule) => (
                  <RuleGateCard key={rule.id} rule={rule} />
                ))}
              </div>
              <button
                onClick={handleAddRule}
                className="mt-3 w-full flex items-center justify-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300
                           border border-dashed border-amber-300 dark:border-amber-800 hover:border-amber-400 rounded-lg py-2 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('workflowEdit.addAnotherRule')}
              </button>
            </div>
          )}

          {linkedRules.length === 0 && (
            <button
              onClick={handleAddRule}
              className="w-full flex items-center justify-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300
                         border border-dashed border-amber-300 dark:border-amber-800 hover:border-amber-400 rounded-lg py-3 transition-colors bg-amber-50/40 dark:bg-amber-950/40"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('workflowEdit.addRuleGateBeforeThese')}
            </button>
          )}

          {/* STEPS with +Rule insertion between each */}
          {steps.map((step, i) => (
            <div key={step.id}>
              <StepConnector onAddRule={handleAddRule} />
              <StepCard step={step} index={i} />
            </div>
          ))}

          {steps.length === 0 && (
            <div className="mt-4 text-center py-8 border-2 border-dashed border-border rounded-lg text-muted-foreground/70 text-sm">
              {t('workflowEdit.noStepsParsedBpmn')}
            </div>
          )}

          {/* END */}
          <StepConnector />
          <div className="border-2 border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg p-3 flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-emerald-800 dark:text-emerald-300 font-semibold text-sm">{t('workflowEdit.automationComplete')}</span>
          </div>
          </>
          )}
        </div>

        {/* Right: metadata + linked rules + recent runs */}
        <div className="w-[260px] shrink-0 overflow-y-auto space-y-6">
          {/* Metadata */}
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-4">{t('common.details')}</h3>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('common.entity')}</dt>
                <dd className="font-medium text-foreground">{entityName}</dd>
              </div>
              {isStateFlow ? (
                <>
                  <div>
                    <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.kind')}</dt>
                    <dd className="font-medium text-foreground">{t('workflowEdit.stateMachine')}</dd>
                  </div>
                  {(() => {
                    const p = parseMermaidStates(wf.mermaid_code ?? '');
                    return (
                      <>
                        <div>
                          <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('common.states')}</dt>
                          <dd className="font-medium text-foreground">{p.states.length}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('common.transitions')}</dt>
                          <dd className="font-medium text-foreground">{p.edges.length}</dd>
                        </div>
                      </>
                    );
                  })()}
                </>
              ) : (
                <>
                  <div>
                    <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.triggerOperation')}</dt>
                    <dd>
                      <span className={`inline px-2 py-0.5 text-xs font-semibold border rounded ${opColor}`}>
                        {operations.name(wf.operation, wf.entity_name)}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.runMode')}</dt>
                    <dd className="text-foreground/80">
                      {wf.trigger_type === 'rule' ? t('workflowEdit.ruleGated') : t('workflowEdit.automatic')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.steps')}</dt>
                    <dd className="font-medium text-foreground">{steps.length}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.ruleGates')}</dt>
                    <dd className="font-medium text-amber-700 dark:text-amber-300">{linkedRules.length}</dd>
                  </div>
                </>
              )}
              {wf.description && (
                <div>
                  <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('common.description')}</dt>
                  <dd className="text-foreground/80">{operations.summary(wf)}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('common.created2')}</dt>
                <dd className="text-foreground/80">{new Date(wf.created_at).toLocaleDateString(formatLocale())}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground/70 mb-0.5">{t('workflowEdit.lastUpdated')}</dt>
                <dd className="text-foreground/80">{new Date(wf.updated_at).toLocaleDateString(formatLocale())}</dd>
              </div>
            </dl>
          </div>

          {/* Quick navigation: linked rules (workflows only) */}
          {!isStateFlow && linkedRules.length > 0 && (
            <div className="bg-card border border-border rounded-lg p-4">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-amber-500" />
                {t('workflowEdit.linkedRules')}
              </h3>
              <div className="space-y-1.5">
                {linkedRules.map((rule) => (
                  <Link
                    key={rule.id}
                    to="/admin/rules/$id/edit"
                    params={{ id: rule.id }}
                    className="flex items-center justify-between text-xs p-2 rounded hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors group"
                  >
                    <span className="text-foreground/80 group-hover:text-amber-800 font-medium truncate max-w-[130px]">
                      {rule.ruleName}
                    </span>
                    <ExternalLink className="h-3 w-3 text-muted-foreground/70 group-hover:text-amber-500 ms-1 shrink-0" />
                  </Link>
                ))}
              </div>
              <button
                onClick={handleAddRule}
                className="mt-2 w-full flex items-center justify-center gap-1 text-xs text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300
                           border border-dashed border-amber-200/60 dark:border-amber-800 hover:border-amber-400 rounded py-1.5 transition-colors"
              >
                <Plus className="h-3 w-3" />
                {t('workflowEdit.newRule')}
              </button>
            </div>
          )}

          {/* Recent runs (workflows only) */}
          {!isStateFlow && (
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3">{t('workflowEdit.recentRuns')}</h3>
            {recentRuns.length === 0 ? (
              <p className="text-sm text-muted-foreground/70">{t('workflowEdit.noRunsRecordedYet')}</p>
            ) : (
              <div className="space-y-2">
                {recentRuns.slice(0, 5).map((run: any) => (
                  <div key={run.id} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      {run.status === 'success'
                        ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        : <AlertCircle className="h-3.5 w-3.5 text-red-400" />}
                      <span className="font-mono text-muted-foreground">{run.entity_id?.slice(0, 8)}…</span>
                    </div>
                    <span className="text-muted-foreground/70">{new Date(run.created_at).toLocaleDateString(formatLocale())}</span>
                  </div>
                ))}
              </div>
            )}
            <Link
              to="/admin/workflows"
              className="text-teal-600 dark:text-teal-400 hover:underline text-xs mt-3 inline-block"
            >
              {t('workflowEdit.viewAllRuns')}
            </Link>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
