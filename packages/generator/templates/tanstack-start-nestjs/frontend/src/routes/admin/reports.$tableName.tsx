import { createFileRoute, Link } from "@tanstack/react-router";
import { FileText, Home } from "lucide-react";
import { useMemo } from "react";
import { ReportDesigner } from "@/components/reports/ReportDesigner";
import { Skeleton } from "@/components/ui/skeleton";
import { tabForTable, useDictionaryTabs } from "@/hooks/use-dictionary-windows";
import { t } from "@/lib/translate";

export const Route = createFileRoute("/admin/reports/$tableName")({
  component: ReportDesignPage,
});

function ReportDesignPage() {
  const { tableName } = Route.useParams();

  // The window this record type is shown in, and its fields: the designer
  // names things the way the screen the record is printed from names them.
  // The URL carries the storage key the design is filed under; nothing on
  // this page displays it.
  const { data: tabs, isLoading } = useDictionaryTabs();
  const tab = tabForTable(tabs, tableName);
  const title = tab?.label ?? t("reports.reportDesigner");

  // Memoised: `ReportDesigner` keys its mount effect on this array, and a fresh
  // one every render would tear the designer down and rebuild it — losing
  // whatever the user had just placed on the page.
  const fields = useMemo(
    () => (tab?.fields ?? []).map((f) => ({ label: f.label, field: f.value })),
    [tab]
  );

  return (
      <div className="flex flex-col h-full">
        <header className="border-b border-border bg-card px-8 py-6 shrink-0">
          <div className="flex items-center gap-3 mb-1 text-sm text-muted-foreground">
            <Link
              to="/dashboard"
              className="flex items-center gap-1 hover:text-primary transition-colors"
            >
              <Home className="h-3.5 w-3.5" />
              {t("common.dashboard")}
            </Link>
            <span className="text-muted-foreground/40">/</span>
            <Link
              to="/admin"
              className="hover:text-primary transition-colors"
            >
              {t("common.admin")}
            </Link>
            <span className="text-muted-foreground/40">/</span>
            <Link
              to="/admin/reports"
              className="hover:text-primary transition-colors"
            >
              {t("reports.reportDesigns")}
            </Link>
            <span className="text-muted-foreground/40">/</span>
            <span className="text-foreground font-medium">{title}</span>
          </div>
          <div className="flex items-center gap-3">
            <FileText className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold text-foreground">
              {t("reports.reportDesigner2")} <span className="text-primary">{title}</span>
            </h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            {t("reports.designDocumentLayoutEntityUsers")}
          </p>
        </header>

        <div className="flex-1 overflow-hidden">
          {isLoading ? (
            <div className="p-6 space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <ReportDesigner tableName={tableName ?? ''} fields={fields} />
          )}
        </div>
      </div>
  );
}
