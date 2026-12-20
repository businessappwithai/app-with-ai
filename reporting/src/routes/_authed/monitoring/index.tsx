import { createFileRoute, Link } from "@tanstack/react-router";
import { MonitoringRuleList } from "@/components/monitoring/MonitoringRuleList";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/page-header";
import { useCanCreate, useCanView } from "@/lib/hooks/usePermissions";

export const Route = createFileRoute("/_authed/monitoring/")({
  component: MonitoringPage,
});

function MonitoringPage() {
  // The API refuses a role without `monitoring_rule:view` with a 403, as the sidebar already hides
  // this screen from it. A person who types the address gets that said, not a list that never
  // loads or, once the request gives up, a "no rules yet" that reads as an empty list.
  const canView = useCanView("monitoring_rule");
  const canCreate = useCanCreate("monitoring_rule");

  return (
    <div className="container mx-auto py-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Monitoring Rules"
          description="Automated threshold monitoring with intelligent alerts"
        />
        {canCreate && (
          <Link to="/monitoring/create">
            <Button>+ New Monitor</Button>
          </Link>
        )}
      </div>

      <Card>
        <CardHeader />
        <CardContent className="pt-0">
          {canView ? (
            <MonitoringRuleList />
          ) : (
            <div role="alert" className="py-16 text-center space-y-1">
              <p className="text-lg font-medium">You do not have access to monitoring rules</p>
              <p className="text-tremor-default text-tremor-content">
                Ask an administrator to grant your role the monitoring rule permission.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
