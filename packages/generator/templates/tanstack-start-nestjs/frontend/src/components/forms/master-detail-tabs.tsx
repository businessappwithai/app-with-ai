/**
 * Master Detail Tabs Component - Swiss Clean Design
 *
 * Displays related entities in elegant tabs for a parent record.
 * Each tab shows a list of related child records with CRUD operations.
 * Tabs are lazy-loaded - data is fetched only when the tab is clicked.
 *
 * Swiss Clean Design Features:
 * - Teal primary (#0D6E6E) with gradient accents
 * - Orange destructive (#E07B54) for warning actions
 * - Rounded corners (rounded-xl, rounded-2xl)
 * - Gradient backgrounds with backdrop blur
 * - Refined borders and subtle shadows
 * - Newsreader, Inter, JetBrains Mono fonts
 *
 * Features:
 * - Lazy loading of tab content
 * - Full CRUD operations on child records
 * - Back navigation returns to tab list
 * - New records appear at top of list after save
 *
 * Auto-generated component
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, ChevronLeft, FileText, Loader2, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DynamicForm } from "@/components/forms/dynamic-form";
import { DynamicTable } from "@/components/tables/dynamic-table";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useTableMetadata } from "@/hooks/use-entities";
import { apiClient } from "@/lib/api-client";
import { t } from "@/lib/translate";
import { cn } from "@/lib/utils";

interface MasterDetailTab {
  id: string;
  label: string;
  tableName: string;
  parentField: string; // Field name in child table that references parent
  icon?: React.ReactNode; // Optional - if not provided, will fetch from sys_table
}

interface MasterDetailTabsProps {
  parentId: string;
  parentTable: string;
  tabs: MasterDetailTab[];
}

export function MasterDetailTabs({ parentId, parentTable, tabs }: MasterDetailTabsProps) {
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const handleTabChange = (tabId: string) => {
    if (activeTab === tabId) {
      // If clicking the same tab, close it
      setActiveTab(null);
    } else {
      // Open the new tab
      setActiveTab(tabId);
    }
  };

  return (
    <div className="space-y-6">
      {/* Tab Navigation - Swiss Clean Design */}
      <div className="rounded-xl border border-primary/20 bg-gradient-to-r from-primary/5 via-primary/10 to-primary/5 backdrop-blur-sm p-1 shadow-sm">
        <nav className="flex flex-wrap gap-1" aria-label={t("common.tabs")}>
          {tabs.map((tab) => (
            <TabWithIcon
              key={tab.id}
              tab={tab}
              isActive={activeTab === tab.id}
              onClick={() => handleTabChange(tab.id)}
            />
          ))}
        </nav>
      </div>

      {/* Tab Content */}
      {activeTab && (
        <MasterDetailTabContent
          key={activeTab}
          tab={tabs.find((t) => t.id === activeTab)!}
          parentId={parentId}
          parentTable={parentTable}
          onClose={() => setActiveTab(null)}
        />
      )}
    </div>
  );
}

/**
 * Tab button with icon fetched from sys_table
 */
interface TabWithIconProps {
  tab: MasterDetailTab;
  isActive: boolean;
  onClick: () => void;
}

function TabWithIcon({ tab, isActive, onClick }: TabWithIconProps) {
  // Fetch table metadata if no icon is provided
  const shouldFetchIcon = !tab.icon;
  const { data: tableMetadata } = useTableMetadata(shouldFetchIcon ? tab.tableName : "");

  const icon = tab.icon || (tableMetadata?.icon && <Icon name={tableMetadata.icon} size={16} />);

  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-200",
        isActive
          ? "bg-gradient-to-r from-primary to-primary/80 text-white shadow-md"
          : "text-muted-foreground hover:bg-primary/10 hover:text-foreground"
      )}
    >
      {icon && <span className="opacity-70">{icon}</span>}
      {tab.label}
    </button>
  );
}

interface MasterDetailTabContentProps {
  tab: MasterDetailTab;
  parentId: string;
  parentTable: string;
  onClose: () => void;
}

function MasterDetailTabContent({
  tab,
  parentId,
  parentTable,
  onClose,
}: MasterDetailTabContentProps) {
  const queryClient = useQueryClient();
  const [isCreating, setIsCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Fetch table metadata for icon if not provided
  const shouldFetchIcon = !tab.icon;
  const { data: tableMetadata } = useTableMetadata(shouldFetchIcon ? tab.tableName : "");
  const icon = tab.icon || (tableMetadata?.icon && <Icon name={tableMetadata.icon} size={20} />);

  // Fetch related records with filter for parent
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [tab.tableName, parentId],
    queryFn: async () => {
      const filterField = tab.parentField;
      // Build query string with filter for parent field
      const params = new URLSearchParams({
        limit: "100",
        [filterField]: parentId,
      });
      const response = await apiClient.get<{ data: any[] }>(
        `/api/bus/${tab.tableName}?${params.toString()}`
      );
      return response.data || [];
    },
    enabled: !!parentId,
  });

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiClient.delete(`/api/bus/${tab.tableName}/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [tab.tableName, parentId] });
      toast.success(t("tabs.recordDeleted"));
    },
    onError: (error: Error) => {
      toast.error(t("tabs.deleteFailed", { message: error.message }));
    },
  });

  // Loading state - Swiss Clean Design
  if (isLoading) {
    return (
      <div className="rounded-xl border border-border/60 bg-gradient-to-br from-card to-card/50 backdrop-blur-sm p-8 shadow-md">
        <div className="flex items-center justify-center py-12">
          <div className="flex flex-col items-center gap-4">
            <Loader2 className="h-12 w-12 animate-spin text-primary/70" />
            <p className="text-sm text-muted-foreground">
              {t("tabs.loading", { label: tab.label.toLowerCase() })}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Error state - Swiss Clean Design
  if (error) {
    return (
      <div className="rounded-xl border-2 border-destructive/50 bg-gradient-to-br from-destructive/10 to-destructive/5 backdrop-blur-sm p-6 shadow-lg shadow-destructive/10">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/20">
            <AlertCircle className="h-6 w-6 text-destructive" />
          </div>
          <div className="flex-1">
            <p className="font-semibold text-destructive">
              {t("tabs.loadFailed", { label: tab.label })}
            </p>
            <p className="text-sm text-muted-foreground mt-1">
              {error instanceof Error ? error.message : t("tabs.unknownError")}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()} className="shadow-sm">
            {t("tabs.retry")}
          </Button>
        </div>
      </div>
    );
  }

  // Create mode - Swiss Clean Design
  if (isCreating) {
    return (
      <div className="rounded-xl border border-border/60 bg-gradient-to-br from-card to-card/50 backdrop-blur-sm p-6 shadow-md">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-sm">
              <Plus className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-xl font-semibold text-foreground">
                {t("common.new", { label: tab.label })}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t("tabs.createNewRecordLinked", { parentTable: parentTable.replace("bus_", "").replace("_", " ") })}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsCreating(false)}
            className="shadow-sm"
          >
            <ChevronLeft className="me-2 h-4 w-4" />
            {t("tabs.backToList")}
          </Button>
        </div>
        <CreateEntityForm
          tableName={tab.tableName}
          parentField={tab.parentField}
          parentId={parentId}
          onCancel={() => setIsCreating(false)}
          onSuccess={() => {
            setIsCreating(false);
            refetch();
          }}
        />
      </div>
    );
  }

  // Edit mode - Swiss Clean Design
  if (selectedId) {
    return (
      <div className="rounded-xl border border-border/60 bg-gradient-to-br from-card to-card/50 backdrop-blur-sm p-6 shadow-md">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-sm">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-xl font-semibold text-foreground">
                {t("common.edit2", { label: tab.label })}
              </h3>
              <p className="text-sm text-muted-foreground">{t("tabs.modifyRecordDetails")}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSelectedId(null)}
            className="shadow-sm"
          >
            <ChevronLeft className="me-2 h-4 w-4" />
            {t("tabs.backToList")}
          </Button>
        </div>
        <EditEntityWrapper
          tableName={tab.tableName}
          recordId={selectedId}
          parentField={tab.parentField}
          onCancel={() => setSelectedId(null)}
          onSuccess={() => {
            setSelectedId(null);
            refetch();
          }}
        />
      </div>
    );
  }

  // List view - Swiss Clean Design
  const hasData = data && data.length > 0;

  return (
    <div className="rounded-xl border border-border/60 bg-gradient-to-br from-card to-card/50 backdrop-blur-sm p-6 shadow-md">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          {icon && (
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-sm">
              {icon}
            </div>
          )}
          <div>
            <h3 className="text-xl font-semibold text-foreground">{tab.label}</h3>
            <p className="text-sm text-muted-foreground">
              {hasData
                ? t("tabs.recordsFound", { count: data.length })
                : t("tabs.noRecordsYet")}
            </p>
          </div>
        </div>
        <Button onClick={() => setIsCreating(true)} className="shadow-md">
          <Plus className="me-2 h-4 w-4" />
          {t("common.new", { label: tab.label })}
        </Button>
      </div>

      {hasData ? (
        <DynamicTable
          data={data}
          tableName={tab.tableName}
          onDelete={(id) => {
            deleteMutation.mutate(id);
          }}
          onView={(id) => setSelectedId(id)}
          onEdit={(id) => setSelectedId(id)}
        />
      ) : (
        <div className="rounded-lg border-2 border-dashed border-border/60 bg-muted/20 p-12 text-center">
          <div className="flex flex-col items-center gap-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted/40">
              <FileText className="h-8 w-8 text-muted-foreground/50" />
            </div>
            <div>
              <p className="text-muted-foreground font-medium">
                {t("tabs.noFound", { label: tab.label.toLowerCase() })}
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {t("tabs.clickNewCreateFirstRecord", { label: tab.label })}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Inline form for creating new records
interface CreateEntityFormProps {
  tableName: string;
  parentField: string;
  parentId: string;
  onCancel: () => void;
  onSuccess: () => void;
}

function CreateEntityForm({
  tableName,
  parentField,
  parentId,
  onCancel,
  onSuccess,
}: CreateEntityFormProps) {
  const mutation = useMutation({
    mutationFn: async (formData: Record<string, unknown>) => {
      // Set the parent field value
      const dataWithParent = {
        ...formData,
        [parentField]: parentId,
      };
      return apiClient.post(`/api/bus/${tableName}`, dataWithParent);
    },
    onSuccess: () => {
      toast.success(t("tabs.recordCreated"));
      onSuccess();
    },
    onError: (error: Error) => {
      toast.error(t("tabs.createFailed", { message: error.message }));
    },
  });

  return (
    <div className="border border-border/40 rounded-lg p-4 bg-muted/10">
      <DynamicForm
        tableName={tableName}
        initialData={{ [parentField]: parentId }}
        onSubmit={async (data) => {
          await mutation.mutateAsync(data);
        }}
        isSaving={mutation.isPending}
        mode="create"
        readOnlyFields={[parentField]}
      />
    </div>
  );
}

// Wrapper for editing entity in place
interface EditEntityWrapperProps {
  tableName: string;
  recordId: string;
  parentField: string;
  onCancel: () => void;
  onSuccess: () => void;
}

function EditEntityWrapper({
  tableName,
  recordId,
  parentField,
  onCancel,
  onSuccess,
}: EditEntityWrapperProps) {
  const { data: record, isLoading } = useQuery({
    queryKey: [tableName, recordId],
    queryFn: () => apiClient.get<any>(`/api/bus/${tableName}/${recordId}`),
    enabled: !!recordId,
    select: (response) => response.data,
  });

  const mutation = useMutation({
    mutationFn: async (formData: Record<string, unknown>) => {
      return apiClient.patch(`/api/bus/${tableName}/${recordId}`, formData);
    },
    onSuccess: () => {
      toast.success(t("tabs.recordUpdated"));
      onSuccess();
    },
    onError: (error: Error) => {
      toast.error(t("tabs.updateFailed", { message: error.message }));
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary/70" />
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="border border-border/40 rounded-lg p-4 bg-muted/10">
      <DynamicForm
        tableName={tableName}
        initialData={record}
        onSubmit={async (data) => {
          await mutation.mutateAsync(data);
        }}
        isSaving={mutation.isPending}
        mode="edit"
        readOnlyFields={[parentField]}
      />
    </div>
  );
}
