import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ConflictField } from "@/lib/version-conflict";
import { t } from "@/lib/translate";

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * What the form offers when someone else saved the record first.
 *
 * Two ways out, and neither is a default: Reload takes the saved record and
 * drops this user's edits; Overwrite saves this user's edits over it (checked
 * again against the version just read, so a third save in the meantime is
 * caught rather than overwritten too). Cancel keeps the edits on screen and
 * saves nothing, for a reader who wants to copy something out first.
 */
export function VersionConflictDialog({
  open,
  entityLabel,
  fields,
  labelOf,
  theirVersion,
  isSaving,
  onReload,
  onOverwrite,
  onCancel,
}: {
  open: boolean;
  entityLabel: string;
  fields: ConflictField[];
  labelOf: (field: string) => string;
  theirVersion?: number;
  isSaving?: boolean;
  onReload: () => void;
  onOverwrite: () => void;
  onCancel: () => void;
}) {
  const clashes = fields.filter((f) => f.clash).length;
  return (
    <AlertDialog open={open} onOpenChange={(next) => (!next ? onCancel() : undefined)}>
      <AlertDialogContent className="max-w-2xl" data-testid="version-conflict-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("versionConflict.changedWhileEditing", { entityLabel: entityLabel.toLowerCase() })}</AlertDialogTitle>
          <AlertDialogDescription>
            {theirVersion
              ? t("versionConflict.savedFirstAtVersion", { version: theirVersion })
              : t("versionConflict.savedFirst")}
            {fields.length === 0
              ? ` ${t("versionConflict.noneDiffer")}`
              : clashes > 0
                ? ` ${t("versionConflict.changedByBoth", { count: clashes })}`
                : ` ${t("versionConflict.changedByThem")}`}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {fields.length > 0 && (
          <div className="max-h-72 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-start">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("common.field")}</th>
                  <th className="px-3 py-2 font-medium">{t("versionConflict.theirSavedValue")}</th>
                  <th className="px-3 py-2 font-medium">{t("versionConflict.yourValue")}</th>
                </tr>
              </thead>
              <tbody>
                {fields.map((f) => (
                  <tr key={f.field} className={f.clash ? "bg-amber-50 dark:bg-amber-950/30" : undefined}>
                    <td className="px-3 py-2 font-medium">
                      {labelOf(f.field)}
                      {f.clash && <span className="ms-2 text-xs text-amber-700 dark:text-amber-400">{t("versionConflict.bothChanged")}</span>}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{show(f.theirs)}</td>
                    <td className="px-3 py-2 font-mono text-xs">{show(f.mine)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AlertDialogFooter className="gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
            {t("versionConflict.keepEditing")}
          </Button>
          <Button variant="outline" onClick={onReload} disabled={isSaving} data-testid="version-conflict-reload">
            {t("versionConflict.reloadTheirVersion")}
          </Button>
          <Button onClick={onOverwrite} disabled={isSaving} data-testid="version-conflict-overwrite">
            {isSaving ? t("common.saving") : t("versionConflict.overwriteWithMine")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
