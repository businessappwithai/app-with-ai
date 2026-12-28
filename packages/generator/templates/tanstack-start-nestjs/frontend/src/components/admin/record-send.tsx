import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Send } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api-client";
import { formatLocale, t } from "@/lib/translate";

interface Recipient {
  id: string;
  name: string;
  email: string;
  roles: string[];
}

interface RecipientRole {
  key: string;
  name: string;
  /** How many people other than the sender hold it. */
  people: number;
}

/** A person or a role, as one row of the list. */
interface Choice {
  /** Unique across both. */
  key: string;
  name: string;
  detail: string;
  to: { to: string } | { toRole: string };
}

/** Something sent to the person looking, as `GET …/:id/received` and the Pending list carry it. */
export interface ReceivedSend {
  from: string | null;
  /** The role it was sent to, when it was not sent to them by name. */
  role: string | null;
  note: string | null;
  at: string;
}

interface RecordSendProps {
  /** The record's endpoint, e.g. `/bus/opportunity`. */
  endpoint: string;
  recordId: string;
  /** The form has changes nobody else would see: sending waits for the save. */
  unsaved?: boolean;
}

/**
 * Send this record to a person or to a role, with a note.
 *
 * The list is the server's (`GET …/:id/recipients`): only roles that can open this
 * kind of record, and people who hold one. Sending gives nobody access; it puts the
 * record in that person's Pending list, or in that of everybody who holds the role.
 */
export function RecordSend({ endpoint, recordId, unsaved }: RecordSendProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState("");
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [note, setNote] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  // Ask once the typing pauses, not on every letter.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  // A press anywhere else closes it; what was typed is kept for when it opens again.
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["record-recipients", endpoint, recordId, asked],
    queryFn: () =>
      apiClient.get<{ data: Recipient[]; more: boolean; roles: RecipientRole[] }>(
        `${endpoint}/${recordId}/recipients`,
        asked ? { search: asked } : undefined
      ),
    enabled: open,
    retry: false,
  });
  const people = data?.data ?? [];
  const groups: Array<{ title: string; testid: string; choices: Choice[] }> = [
    {
      title: t("common.roles"),
      testid: "record-send-role",
      choices: (data?.roles ?? []).map((role) => ({
        key: `role:${role.key}`,
        name: role.name,
        detail: t("roles.usersHold", { count: role.people }),
        to: { toRole: role.key },
      })),
    },
    {
      title: t("recordSend.people"),
      testid: "record-send-person",
      choices: people.map((person) => ({
        key: person.id,
        name: person.name,
        detail: [person.roles.join(", "), person.email].filter(Boolean).join(" · "),
        to: { to: person.id },
      })),
    },
  ].filter((group) => group.choices.length > 0);

  const send = useMutation({
    mutationFn: (choice: Choice) =>
      apiClient.post(`${endpoint}/${recordId}/send`, {
        ...choice.to,
        note: note.trim() || undefined,
      }),
    onSuccess: (_sent, choice) => {
      toast.success(t("recordSend.sentTo", { name: choice.name }));
      setOpen(false);
      setChosen(null);
      setNote("");
      setSearch("");
      button.current?.focus();
    },
    onError: (err: any) => toast.error(err?.message ?? t("recordSend.couldNotSend")),
  });

  return (
    <div className="relative">
      <Button
        ref={button}
        type="button"
        size="sm"
        variant="outline"
        disabled={unsaved}
        title={unsaved ? t("recordSend.saveFirst") : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        data-testid="record-send"
      >
        <Send className="me-1 h-3 w-3" aria-hidden="true" />
        {t("recordSend.send")}
      </Button>
      {open && (
        <div
          ref={panel}
          role="dialog"
          aria-label={t("recordSend.sendRecordTo")}
          data-testid="record-send-panel"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setOpen(false);
            button.current?.focus();
          }}
          className="absolute start-0 top-full z-50 mt-1 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md max-sm:fixed max-sm:inset-x-4 max-sm:bottom-4 max-sm:top-auto max-sm:w-auto max-sm:max-w-none"
        >
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-find`}>{t("recordSend.sendRecordTo")}</Label>
            <Input
              id={`${id}-find`}
              autoFocus
              autoComplete="off"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("recordSend.findRecipient")}
              className="h-8 text-sm"
            />
          </div>
          <div
            role="radiogroup"
            aria-label={t("recordSend.sendRecordTo")}
            className="max-h-60 overflow-y-auto rounded-md border border-border"
          >
            {isLoading ? (
              <Loader2 className="m-3 h-4 w-4 animate-spin text-muted-foreground" />
            ) : error ? (
              <p role="alert" className="p-3 text-xs text-destructive">
                {error.message}
              </p>
            ) : groups.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">
                {asked ? t("recordSend.noOneMatches") : t("recordSend.nobodyElseCanOpen")}
              </p>
            ) : (
              groups.map((group) => (
                <div key={group.testid} role="group" aria-label={group.title}>
                  <p className="bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
                    {group.title}
                  </p>
                  {group.choices.map((choice) => (
                    <label
                      key={choice.key}
                      data-testid={group.testid}
                      className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm hover:bg-primary/5 has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring"
                    >
                      <input
                        type="radio"
                        name={`${id}-to`}
                        className="mt-1 accent-primary"
                        checked={chosen?.key === choice.key}
                        onChange={() => setChosen(choice)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{choice.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{choice.detail}</span>
                      </span>
                    </label>
                  ))}
                </div>
              ))
            )}
          </div>
          {data?.more && (
            <p className="text-xs text-muted-foreground">
              {t("recordSend.moreTypeToFind", { count: people.length })}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-note`}>{t("recordSend.note")}</Label>
            <Textarea
              id={`${id}-note`}
              rows={3}
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("recordSend.notePlaceholder")}
              className="text-sm"
            />
          </div>
          <Button
            type="button"
            size="sm"
            className="w-full"
            disabled={!chosen || send.isPending}
            onClick={() => chosen && send.mutate(chosen)}
            data-testid="record-send-confirm"
          >
            {send.isPending && <Loader2 className="me-1 h-3 w-3 animate-spin" />}
            {/* The one chosen may have been typed out of the list: say who it is. */}
            <span className="truncate">
              {chosen ? t("recordSend.sendToName", { name: chosen.name }) : t("recordSend.chooseRecipient")}
            </span>
          </Button>
        </div>
      )}
    </div>
  );
}

/** Close what the person was sent about a record: it leaves their Pending list. */
export function useReceivedDone(endpoint: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recordId: string) => apiClient.post(`${endpoint}/${recordId}/received/done`, {}),
    onSuccess: (_done, recordId) => {
      toast.success(t("recordSend.markedAsDone"));
      queryClient.invalidateQueries({ queryKey: ["record-received", endpoint, recordId] });
      queryClient.invalidateQueries({ queryKey: ["ad-list", endpoint] });
    },
    onError: (err: any) => toast.error(err?.message ?? t("recordSend.couldNotMarkDone")),
  });
}

/** Who sent it and what they wrote. A note is drawn as the text somebody typed. */
export function ReceivedNote({ item, className }: { item: ReceivedSend; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs font-medium">
        <span className="me-2">
          {item.role
            ? t("recordSend.sentToRoleBy", { role: item.role, name: item.from ?? "–" })
            : t("recordSend.sentToYouBy", { name: item.from ?? "–" })}
        </span>
        <time dateTime={item.at} className="inline-block font-normal text-muted-foreground">
          {new Date(item.at).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" })}
        </time>
      </p>
      {item.note && <p dir="auto" className="mt-0.5 whitespace-pre-wrap break-words text-sm">{item.note}</p>}
    </div>
  );
}

/** On the record itself: what the person looking was sent about it, until they are done with it. */
export function ReceivedBanner({ endpoint, recordId }: { endpoint: string; recordId: string }) {
  const { data = [] } = useQuery({
    queryKey: ["record-received", endpoint, recordId],
    queryFn: () => apiClient.get<ReceivedSend[]>(`${endpoint}/${recordId}/received`),
    enabled: !!recordId,
    staleTime: 0,
    retry: false,
  });
  const done = useReceivedDone(endpoint);
  if (data.length === 0) return null;
  return (
    <section
      data-testid="record-received"
      className="mx-6 mt-3 flex flex-wrap items-start gap-3 rounded-md border border-sky-300 bg-sky-50 px-4 py-3 text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100"
    >
      <div className="min-w-0 flex-1 space-y-2">
        {data.map((item) => (
          <ReceivedNote key={`${item.at}:${item.from}`} item={item} />
        ))}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={done.isPending}
        onClick={() => done.mutate(recordId)}
        data-testid="record-received-done"
      >
        <Check className="me-1 h-3 w-3" aria-hidden="true" />
        {t("recordSend.markAsDone")}
      </Button>
    </section>
  );
}
