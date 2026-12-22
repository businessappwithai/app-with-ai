import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CATALOG_PAGE_SIZE, type CatalogListKind, type CatalogListState } from "@/lib/hooks/use-catalog-list";
import type { useMobileSwitch } from "@/lib/hooks/use-catalog-list";

/** Above a list of reports, charts or dashboards: find one, or see only what the phone app shows. */
export function CatalogFilters({ kind, list }: { kind: CatalogListKind; list: CatalogListState }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-4">
      <div className="relative w-full max-w-sm">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-tremor-content" />
        <Input
          aria-label={`Search ${kind}`}
          className="pl-8"
          placeholder={`Search ${kind}...`}
          value={list.search}
          onChange={(event) => list.setSearch(event.target.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch id={`${kind}-only-mobile`} checked={list.onlyMobile} onCheckedChange={list.setOnlyMobile} />
        <Label htmlFor={`${kind}-only-mobile`}>Only in the mobile app</Label>
      </div>
    </div>
  );
}

/** Below it: where in the list this page is. */
export function CatalogPager({ list }: { list: CatalogListState }) {
  if (list.totalPages <= 1) return null;
  const first = list.page * CATALOG_PAGE_SIZE + 1;
  const last = Math.min(first + CATALOG_PAGE_SIZE - 1, list.total);
  return (
    <div className="mt-4 flex items-center justify-between text-tremor-default text-tremor-content">
      <span>
        {first}–{last} of {list.total}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={list.page === 0}
          onClick={() => list.setPage(list.page - 1)}
        >
          <ChevronLeft className="mr-1 h-4 w-4" />
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={list.page + 1 >= list.totalPages}
          onClick={() => list.setPage(list.page + 1)}
        >
          Next
          <ChevronRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/** One row's switch. Whether this person may change this row is the server's answer. */
export function MobileAppSwitch({
  row,
  canEdit,
  mutation,
}: {
  row: { id: string; name: string; is_mobile?: boolean };
  canEdit: boolean;
  mutation: ReturnType<typeof useMobileSwitch>;
}) {
  return (
    <Switch
      aria-label={`Show in mobile app: ${row.name}`}
      checked={row.is_mobile === true}
      disabled={!canEdit || (mutation.isPending && mutation.variables?.id === row.id)}
      onCheckedChange={(isMobile) => mutation.mutate({ id: row.id, name: row.name, isMobile })}
    />
  );
}
