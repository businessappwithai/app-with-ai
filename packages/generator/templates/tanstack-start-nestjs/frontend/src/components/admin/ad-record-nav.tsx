import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/translate";

interface ADRecordNavProps {
  currentIndex: number;
  totalCount: number;
  page: number;
  pageSize: number;
  canGoPrev: boolean;
  canGoNext: boolean;
  onFirst: () => void;
  onPrev: () => void;
  onNext: () => void;
  onLast: () => void;
}

export function ADRecordNav({
  currentIndex,
  totalCount,
  page,
  pageSize,
  canGoPrev,
  canGoNext,
  onFirst,
  onPrev,
  onNext,
  onLast,
}: ADRecordNavProps) {
  const globalPosition = (page - 1) * pageSize + currentIndex + 1;

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        onClick={onFirst}
        disabled={!canGoPrev}
        aria-label={t("adRecordNav.firstRecord")}
      >
        <ChevronsLeft className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        onClick={onPrev}
        disabled={!canGoPrev}
        aria-label={t("adRecordNav.previousRecord")}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>

      <span className="text-sm text-muted-foreground px-2 min-w-[80px] text-center tabular-nums">
        {totalCount === 0 ? "0 of 0" : t("adRecordNav.of", { globalPosition, totalCount })}
      </span>

      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        onClick={onNext}
        disabled={!canGoNext}
        aria-label={t("adRecordNav.nextRecord")}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0"
        onClick={onLast}
        disabled={!canGoNext}
        aria-label={t("adRecordNav.lastRecord")}
      >
        <ChevronsRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
