import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@/lib/translate";

interface MobileSidebarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

export function MobileSidebar({ open, onOpenChange, children }: MobileSidebarProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
        <DialogPrimitive.Content
          className={cn(
            "fixed inset-y-0 start-0 z-50 h-full w-64 bg-background border-e border-border shadow-lg",
            "data-[state=open]:animate-in data-[state=closed]:animate-out",
            "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
            "rtl:data-[state=closed]:slide-out-to-right rtl:data-[state=open]:slide-in-from-right",
            "duration-200 md:hidden"
          )}
          aria-describedby={undefined}
        >
          {/* A dialog must be named; Radix reports one without a Title as an error. */}
          <DialogPrimitive.Title className="sr-only">{t("mobileSidebar.navigationMenu")}</DialogPrimitive.Title>
          <div className="flex flex-col h-full overflow-y-auto">{children}</div>
          <DialogPrimitive.Close asChild>
            <Button
              variant="ghost"
              size="icon"
              className="absolute end-2 top-4 h-8 w-8"
              aria-label={t("mobileSidebar.closeNavigation")}
            >
              <X className="h-4 w-4" />
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
