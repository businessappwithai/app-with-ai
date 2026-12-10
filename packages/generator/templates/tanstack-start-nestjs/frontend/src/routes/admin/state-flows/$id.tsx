/**
 * State Flows — one flow.
 *
 * A status flow is a `kind: state` workflow definition, and the workflow
 * definition page is where it is drawn: it shows the StateFlowEditor (states,
 * transitions, live preview, per-role move permissions) for such a definition.
 * This route gives a flow an address under State Flows and hands it to that
 * page, so there is one editor rather than two that drift apart.
 */

import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/state-flows/$id")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/admin/workflow-definitions/$id/edit",
      params: { id: params.id },
      replace: true,
    });
  },
});
