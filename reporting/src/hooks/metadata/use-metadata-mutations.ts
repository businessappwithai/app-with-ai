/**
 * Metadata Mutations Hooks
 *
 * Re-reading a data source's schema into its entity and field metadata.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message?: string;
  };
}

/** What `POST /api/data-sources/:id/inspect` answers once the schema has been read. */
interface InspectResult {
  entities_count: number;
  entities_updated: number;
  total_entities: number;
  message: string;
}

/**
 * Re-read a data source's schema. This is the data source's inspection — the same call the Data
 * Sources page makes — which creates entities for new tables and refreshes the existing ones.
 */
export function useSyncDatasource() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ dataSourceId }: { dataSourceId: string }) => {
      const response = await fetch(
        `/api/data-sources/${encodeURIComponent(dataSourceId)}/inspect`,
        {
          method: "POST",
        }
      );

      if (!response.ok) {
        const error: ApiResponse<never> = await response.json();
        throw new Error(error.error?.message || "Failed to sync datasource");
      }

      return response.json() as Promise<ApiResponse<InspectResult>>;
    },
    onSuccess: (data) => {
      const result = data.data;
      toast.success(
        result
          ? `Datasource synced: ${result.entities_count} new and ${result.entities_updated} updated entities`
          : "Datasource synced"
      );

      queryClient.invalidateQueries({ queryKey: ["metadata-entities"] });
      queryClient.invalidateQueries({ queryKey: ["datasource-entities"] });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to sync datasource");
    },
  });
}
