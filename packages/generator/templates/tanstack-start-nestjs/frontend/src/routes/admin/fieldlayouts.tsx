import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/fieldlayouts")({
  component: () => <Outlet />,
});
