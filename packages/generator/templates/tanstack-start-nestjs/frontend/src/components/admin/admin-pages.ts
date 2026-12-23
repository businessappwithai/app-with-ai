import type { ElementType } from "react";
import {
  AppWindow,
  Database,
  FileText,
  GitBranch,
  Hash,
  History,
  Languages,
  LayoutList,
  Printer,
  Scale,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Tags,
  UserCog,
  Users,
  Zap,
} from "lucide-react";
import { t } from "@/lib/translate";

export interface AdminPage {
  title: string;
  description: string;
  icon: ElementType;
  to: string;
}

/**
 * The single list of admin pages — drives both the dashboard cards and the
 * sidebar navigation so the two are always identical.
 *
 * Order here is the order shown on the dashboard and in the sidebar.
 * Every top-level route under /admin/ has an entry here.
 */
export const ADMIN_PAGES: AdminPage[] = [
  {
    get title() {
      return t("adminPages.tableAndColumn");
    },
    get description() {
      return t("adminPages.browseDatabaseTablesTheirColumn");
    },
    icon: Database,
    to: "/admin/tables",
  },
  {
    get title() {
      return t("adminPages.windowTabField");
    },
    get description() {
      return t("adminPages.manageApplicationWindowsNestedTabs");
    },
    icon: AppWindow,
    to: "/admin/windows",
  },
  {
    get title() {
      return t("adminPages.element");
    },
    get description() {
      return t("adminPages.manageSystemElementsColumnNames");
    },
    icon: FileText,
    to: "/admin/elements",
  },
  {
    get title() {
      return t("adminPages.reference");
    },
    get description() {
      return t("adminPages.manageDataTypesValidationRules");
    },
    icon: Hash,
    to: "/admin/references",
  },
  {
    get title() {
      return t("adminPages.entityCategories");
    },
    get description() {
      return t("adminPages.organiseEntitiesIntoNamedGroups");
    },
    icon: Tags,
    to: "/admin/categories",
  },
  {
    get title() {
      return t("adminPages.fieldLayouts");
    },
    get description() {
      return t("adminPages.arrangeFieldsEachWindowTab");
    },
    icon: LayoutList,
    to: "/admin/fieldlayouts",
  },
  {
    get title() {
      return t("adminPages.businessRules");
    },
    get description() {
      return t("adminPages.decisionTablesValidateTransformTrigger");
    },
    icon: Scale,
    to: "/admin/rules-list",
  },
  {
    get title() {
      return t("adminPages.workflows");
    },
    get description() {
      return t("adminPages.automatedProcessesTriggeredRecordEvents");
    },
    icon: Zap,
    to: "/admin/workflows-list",
  },
  {
    get title() {
      return t("adminPages.stateFlows");
    },
    get description() {
      return t("adminPages.statusLifecyclesControlHowRecords");
    },
    icon: GitBranch,
    to: "/admin/state-flows",
  },
  {
    get title() {
      return t("adminPages.workflowRunHistory");
    },
    get description() {
      return t("adminPages.monitorWorkflowExecutionHistoryStatus");
    },
    icon: History,
    to: "/admin/workflows",
  },
  {
    get title() {
      return t("adminPages.userManagement");
    },
    get description() {
      return t("adminPages.createManageApplicationUsersAssign");
    },
    icon: Users,
    to: "/admin/users",
  },
  {
    get title() {
      return t("adminPages.roleManagement");
    },
    get description() {
      return t("adminPages.createManageRolesDefineWhat");
    },
    icon: UserCog,
    to: "/admin/roles",
  },
  {
    get title() {
      return t("adminPages.accessControls");
    },
    get description() {
      return t("adminPages.grantRevokeEntityLevelRead");
    },
    icon: Shield,
    to: "/admin/access-controls",
  },
  {
    get title() {
      return t("adminPages.auditLog");
    },
    get description() {
      return t("adminPages.immutableTamperProofAuditTrail");
    },
    icon: ShieldCheck,
    to: "/admin/audit",
  },
  {
    get title() {
      return t("adminPages.reportDesigns");
    },
    get description() {
      return t("adminPages.designPrintableDocumentReportsEach");
    },
    icon: Printer,
    to: "/admin/reports",
  },
  {
    get title() {
      return t("adminPages.systemConfiguration");
    },
    get description() {
      return t("adminPages.runtimeSettingsAiEndpointsFeature");
    },
    icon: SlidersHorizontal,
    to: "/admin/system-config",
  },
  {
    get title() {
      return t("adminPages.translations");
    },
    get description() {
      return t("adminPages.translationsDescription");
    },
    icon: Languages,
    to: "/admin/translations",
  },
];
