import { describe, expect, it } from "vitest";
import {
  assignKeys,
  buildCatalogue,
  type DictionaryRows,
  mergeDefault,
  mergeRegenerated,
  parseCatalogue,
  serializeCatalogue,
  stateLabel,
  mergeMessages,
  neededKeys,
} from "../catalogue";

function dictionary(): DictionaryRows {
  return {
    windows: [
      { id: "w1", name: "Order" },
      { id: "w2", name: "Audit Log", route: "/admin/audit" },
    ],
    tables: [
      { id: "t1", name: "Order", tableName: "bus_order", windowId: "w1" },
      { id: "t2", name: "Order Line", tableName: "bus_order_line" },
    ],
    tabs: [
      { id: "b1", name: "Order", windowId: "w1", tableId: "t1", level: 0 },
      { id: "b2", name: "Lines", windowId: "w1", tableId: "t2", level: 1 },
    ],
    fields: [
      { id: "f1", name: "Customer", tabId: "b1", columnName: "customer_id" },
      { id: "f2", name: "Quantity", tabId: "b2", columnName: "quantity" },
      { id: "f3", name: "Gone", tabId: "b2", columnName: "gone", active: false },
    ],
    groups: [
      { id: "g1", name: "Details", tabId: "b1" },
      { id: "g2", name: "Details", tabId: "b1" },
    ],
    categories: [{ id: "c1", name: "Sales", code: "sales-dept" }],
    values: [
      { id: "v1", name: "A positive", list: "BloodType", value: "A+" },
      { id: "v2", name: "A negative", list: "BloodType", value: "A-" },
    ],
  };
}

describe("the label catalogue", () => {
  it("makes keys of table and column names", () => {
    const rows = dictionary();
    assignKeys(rows);
    expect(Object.keys(buildCatalogue(rows))).toEqual([
      "category.sales_dept",
      "enum.blood_type.A+",
      "enum.blood_type.A-",
      "field.order.order.customer_id",
      "field.order.order_line.quantity",
      "group.order.order.details",
      "group.order.order.details_2",
      "tab.order.order",
      "tab.order.order_line",
      "window.order",
      "window.sys.audit",
    ]);
    expect(rows.tables.map((table) => table.key)).toEqual(["window.order", "tab.order.order_line"]);
  });

  it("keeps a row's key when the row is renamed", () => {
    const rows = dictionary();
    assignKeys(rows);
    rows.groups[0]!.name = "Something else";
    rows.categories[0]!.code = "moved";
    expect(assignKeys(rows)).toEqual([]);
    expect(buildCatalogue(rows)["group.order.order.details"]).toEqual({ name: "Something else" });
  });

  it("names every status of a flow and its Reopen button", () => {
    const rows = dictionary();
    assignKeys(rows);
    const out = buildCatalogue(rows, {
      bus_order: { hasMachine: true, values: ["closed_won"] },
      bus_order_line: { hasMachine: false, values: ["draft"] },
    });
    expect(out["state.order.closed_won"]).toEqual({ name: "Closed won" });
    expect(out["action.order.reopen"]).toEqual({ name: "Reopen" });
    expect(Object.keys(out).filter((key) => key.startsWith("state."))).toHaveLength(1);
  });

  it("reads back what it wrote, and refuses what is not a label file", () => {
    const rows = dictionary();
    assignKeys(rows);
    const out = buildCatalogue(rows);
    expect(parseCatalogue(serializeCatalogue(out))).toEqual(out);
    expect(() => parseCatalogue("[]")).toThrow();
    expect(parseCatalogue('{"a":{"name":""},"b":{"name":"B"}}')).toEqual({ b: { name: "B" } });
  });

  it("spells a status as its button does", () => {
    expect(["closed_won", "QUALIFICATION", "in-review"].map(stateLabel)).toEqual([
      "Closed won",
      "Qualification",
      "In review",
    ]);
  });
});

describe("bringing the default file into step", () => {
  it("takes the dictionary's name, and keeps a corrected plural and a status's words", () => {
    expect(
      mergeDefault(
        {
          "window.a": { name: "Staff", plural: "Staffs" },
          "window.b": { name: "New", plural: "News" },
          "state.a.open": { name: "Open" },
        },
        {
          "window.a": { name: "Staff", plural: "Staff" },
          "window.b": { name: "Old", plural: "Oldies" },
          "state.a.open": { name: "Being worked on" },
          "field.gone": { name: "Gone" },
        }
      )
    ).toEqual({
      "window.a": { name: "Staff", plural: "Staff" },
      "window.b": { name: "New", plural: "News" },
      "state.a.open": { name: "Being worked on" },
    });
  });

  it("keeps an edited word when the model is generated again, and follows the model elsewhere", () => {
    expect(
      mergeRegenerated(
        { edited: { name: "One" }, untouched: { name: "Two" }, removed: { name: "Three" } },
        {
          edited: { name: "Mine" },
          untouched: { name: "Two" },
          removed: { name: "Three" },
          added: { name: "In the app" },
        },
        { edited: { name: "Uno" }, untouched: { name: "Due" } }
      )
    ).toEqual({
      added: { name: "In the app" },
      edited: { name: "Mine" },
      untouched: { name: "Due" },
    });
  });
});

describe("files of messages", () => {
  it("a regeneration keeps a corrected text, takes a new one, and drops one that is gone", () => {
    expect(
      mergeMessages(
        { save: "Save", gone: "Gone", back: "Back" },
        { save: "Keep", gone: "Gone", back: "Back", own_few: "x" },
        { save: "Store", back: "Go back", more: "More" }
      )
    ).toEqual({ own_few: "x", save: "Keep", back: "Go back", more: "More" });
  });

  it("asks a language for the forms it has, from English's own two", () => {
    const source = {
      rows_one: "{count} row",
      rows_other: "{count} rows",
      name_other: "Other name",
    };
    expect([...neededKeys(source, ["one", "few", "many", "other"])]).toEqual([
      ["rows_one", "{count} row"],
      ["rows_few", "{count} rows"],
      ["rows_many", "{count} rows"],
      ["rows_other", "{count} rows"],
      ["name_other", "Other name"],
    ]);
    expect([...neededKeys(source, ["other"]).keys()]).toEqual(["rows_other", "name_other"]);
  });
});
