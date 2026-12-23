import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import { checkAndFix } from "../../../../../common/language/browser/fixer.entry";
import {
  LUCIDE_ICONS,
  SUGGESTED_ICONS,
  iconId,
  iconLabel,
  suggestIcon,
} from "../../../../../common/language/icons";

const MODEL = `%%meta name: Clinic
%%category name: Care; icon: flask; entities: Patient
%%entity Patient help: Somebody the clinic treats, from the first call onwards.
%%entity PurchaseOrder icon: no-such-icon
erDiagram
    Patient {
        string id PK
        string name
    }
    PurchaseOrder {
        string id PK
        string name
    }
    Invoice {
        string name
    }
`;

const icons = (source: string) =>
  checkSource(source)
    .issues.filter((issue) => ["EML169", "EML179"].includes(issue.code))
    .map((issue) => `${issue.code} ${issue.line} ${issue.context}`);

describe("the icon that explains an entity", () => {
  it("is asked for on every entity, and has to be one that can be drawn", () => {
    expect(icons(MODEL)).toEqual([
      "EML179 4 no-such-icon=ShoppingCart",
      "EML179 2 flask=FlaskConical",
      "EML169 3 Patient=UserRound",
      "EML169 14 Invoice=ReceiptText",
    ]);
  });

  it("is written by the fixer, beside the entity it is about", () => {
    const { source } = checkAndFix(MODEL);
    expect(icons(source)).toEqual([]);
    expect(source).toContain("onwards.\n%%entity Patient icon: UserRound\n");
    expect(source).toContain("%%entity PurchaseOrder icon: ShoppingCart\n");
    expect(source).toContain("    %%entity Invoice icon: ReceiptText\n    Invoice {");
    expect(source).toContain("icon: FlaskConical; entities: Patient");
  });

  it("is suggested only from names lucide has, by what the entity is", () => {
    expect(SUGGESTED_ICONS.filter((icon) => !LUCIDE_ICONS.has(icon))).toEqual([]);
    expect(
      ["PATIENT", "WorkOrder", "Gizmo", "InvoiceLines"].map((name) => suggestIcon(name))
    ).toEqual(["user-round", "wrench", "box", "receipt-text"]);
    expect(suggestIcon("InvoiceLine", new Set(["receipt-text"]))).toBe("receipt");
  });

  it("reads the same however it is spelled", () => {
    for (const name of ["LayoutGrid", "layout_grid", "layout-grid"]) {
      expect(iconId(name)).toBe("layout-grid");
    }
    for (const id of SUGGESTED_ICONS) expect(iconId(iconLabel(id))).toBe(id);
  });
});
