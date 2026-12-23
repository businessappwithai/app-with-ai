import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ADDetailShell } from "@/components/admin/ad-detail-shell";
import { EntityIconField } from "@/components/admin/entity-icon-field";
import { TABLE_LEVEL } from "@/components/admin/ad-window-configs";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api-client";
import { t } from "@/lib/translate";

export const Route = createFileRoute("/admin/table/$tableId/")({
  component: TableDetailPage,
});

function SetupDictionaryButton({ tableId }: { tableId: string }) {
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  // Load the table record to get the entity name
  const { data: tableRecord } = useQuery({
    queryKey: ["sys_table", tableId],
    queryFn: () => apiClient.get<{ table_name: string; name: string }>(`/sys/tables/${tableId}`),
  });

  const handleSetup = async () => {
    if (!tableRecord?.table_name) return;
    const tableName = tableRecord.table_name;
    // strip 'bus_' prefix to get entity name
    const entity = tableName.startsWith("bus_") ? tableName.slice(4) : tableName;
    setStatus("loading");
    try {
      const result = await apiClient.post<{ created: string[] }>(
        `/bus/${entity}/setup-dictionary`,
        {}
      );
      const count = result.created.length;
      setMessage(
        count === 0
          ? t("tableSetup.alreadyConfiguredNothingCreate")
          : t("tableSetup.createdRecordS", { count, created: result.created.join(", ") })
      );
      setStatus("done");
    } catch (err: any) {
      setMessage(err?.message || t("tableSetup.failedSetupDictionary"));
      setStatus("error");
    }
  };

  if (!tableRecord?.table_name) return null;

  return (
    <div className="flex items-center gap-3 px-6 py-3 border-b bg-amber-50 dark:bg-amber-950/40">
      <Button
        size="sm"
        variant="outline"
        onClick={handleSetup}
        disabled={status === "loading"}
        className="border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40"
      >
        {status === "loading" ? t("tableSetup.settingUp") : t("tableSetup.setupDictionaryWindowTabFields")}
      </Button>
      {status !== "idle" && (
        <span
          className={`text-sm ${status === "error" ? "text-red-600 dark:text-red-400" : status === "done" ? "text-green-700 dark:text-green-300" : "text-amber-700 dark:text-amber-300"}`}
        >
          {message}
        </span>
      )}
      {status === "idle" && (
        <span className="text-xs text-amber-700 dark:text-amber-300">
          {t("tableSetup.autoCreatesSysWindowSys")}
        </span>
      )}
    </div>
  );
}

function TableDetailPage() {
  const { tableId } = Route.useParams();
  return (
    <div className="flex flex-col h-full">
      <SetupDictionaryButton tableId={tableId} />
      <div className="flex-1 overflow-auto">
        {/* Above the generic form, because it is the one field on this record
            that is not a text box: it has a preview, a file picker and its own
            endpoint. The form's `icon` row still edits the same column. */}
        <div className="p-4 pb-0">
          <EntityIconField tableId={tableId} />
        </div>
        <ADDetailShell level={TABLE_LEVEL} recordId={tableId} parentContext={[]} />
      </div>
    </div>
  );
}
