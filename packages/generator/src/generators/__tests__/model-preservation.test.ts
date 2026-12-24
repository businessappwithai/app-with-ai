/**
 * An enhancement keeps what the user uploaded.
 *
 * Every other check reads one document, so a model with half its reports deleted
 * checked clean and the only thing between the user and that file was a language
 * model counting its own work. These hold the comparison that replaced the
 * counting: nothing that carries meaning can be deleted or altered unreported,
 * nothing that only looks different is reported, and `restore` puts back exactly
 * what went without undoing what was added.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import {
  compareWithBase,
  MAX_FIX_CYCLES,
  repairUntilSettled,
  restoreBase,
} from "../../../../../common/language/enhance";
import {
  comparePreservation,
  formatPreservation,
} from "../../../../../common/language/preservation";

const ROOT = join(__dirname, "../../../../..");
const EXAMPLES = join(ROOT, "common/language/examples");
const read = (path: string) => readFileSync(path, "utf8");
const crm = read(join(EXAMPLES, "crm.eml.mmd"));
const studio = read(join(ROOT, "tests/test-data/dance-studio-workflows.eml.mmd"));

const codes = (base: string, next: string) =>
  compareWithBase(base, next).issues.map((issue) => `${issue.code} ${issue.item}`);

/** A small model with one of everything the comparison treats differently. */
const SHOP = `%%meta name: Shop
%%meta version: 1.0.0
%%category name: Sales; icon: tag; entities: Order, Customer
%%entity Customer help: Who buys from the shop and where to write to them.
%%entity Order help: One purchase, from the basket to the doorstep.
%%field Customer.email help: Where the receipt is sent after payment.
%%field Order.status enum: OrderStatus
%%enum OrderStatus: open=Open, paid=Paid, shipped=On its way
%%section entity: Order; name: Main; help: What was bought.; rows: customer_id, total | status
%%index Order(customer_id, total)
%%rbac role:clerk|role:manager on Order.read
erDiagram
    Customer {
        string id PK
        string name
        string email UNIQUE
        string fax OPTIONAL
    }
    Order {
        string id PK
        string customer_id FK
        decimal total
        string status
    }
    Customer ||--o{ Order : places

%%workflow orderLife entity: Order kind: state
stateDiagram-v2
    [*] --> open
    open --> paid : pay
    paid --> shipped : ship
    shipped --> [*]

%%rule bigOrder on Order event: beforeCreate priority: 10
flowchart TD
    A([Start]) --> B{Too big?}
    B -->|yes| C[Refuse]
    B -->|no| D([End])
%%action refuse type: validation-error when: total > 1000 message: That order is too large.

%%report open_orders title: Open orders entity: Order chart: bar x: status y: n sql: SELECT status, count(*) AS n FROM bus_order GROUP BY status
%%report totals title: Totals entity: Order chart: bar x: status y: t sql: SELECT status, sum(total) AS t FROM bus_order GROUP BY status
%%dashboard sales title: Sales role: clerk reports: open_orders, totals help: How the shop is doing.
`;

const swap = (from: string | RegExp, to: string, source = SHOP) => {
  const next = source.replace(from, () => to);
  expect(next, `nothing matched ${from}`).not.toBe(source);
  return next;
};

describe("what is not a difference", () => {
  it.each(readdirSync(EXAMPLES).filter((name) => name.endsWith(".mmd")))(
    "%s is itself, reindented and with its comments gone",
    (name) => {
      const source = read(join(EXAMPLES, name));
      const reindented = source
        .split("\n")
        .filter((line) => !/^\s*%%(\s*$|\s*[=-])/.test(line))
        .map((line) => `  ${line.trim()}  `)
        .join("\r\n");
      const same = compareWithBase(source, source);
      expect(same.issues).toEqual([]);
      expect(same.preserved).toBe(true);
      expect(codes(source, reindented)).toEqual([]);
    }
  );

  it("moving a line, bumping the version and spelling a modifier the other way", () => {
    const next = swap("%%meta version: 1.0.0\n", "%%meta version: 2.0.0\n")
      .replace("%%entity Customer help: Who buys from the shop and where to write to them.\n", "")
      .replace("UNIQUE", "UK")
      .replace(
        "erDiagram",
        "%%entity Customer help: Who buys from the shop and where to write to them.\nerDiagram"
      );
    expect(codes(SHOP, next)).toEqual([]);
  });
});

describe("a deletion is always reported", () => {
  /** Lines whose loss changes nothing: blank, prose, a brace, a repeated declaration. */
  const means = (line: string) => {
    const text = line.trim();
    return (
      text !== "" && text !== "}" && !/^%%+(\s|[=-]|$)/.test(text) && !/^%%meta version/.test(text)
    );
  };

  it.each([
    ["the shop", SHOP],
    ["the CRM", crm],
    ["the dance studio with every behaviour construct", studio],
  ])("every line of %s", { timeout: 300_000 }, (_, source) => {
    const lines = source.split("\n");
    const unreported: string[] = [];
    let checked = 0;
    // With no fault to blame a loss on, and without checking the model again per line.
    const faultless = {
      check: () => ({ issues: [] }),
      repair: (text: string) => ({ source: text, fixes: [] }),
    };
    // Every line, or an even sample of a model whose every line takes most of a minute.
    const step = Math.ceil(lines.length / 1000) ** 2;
    for (let i = 0; i < lines.length; i += step) {
      const line = lines[i] ?? "";
      if (!means(line)) continue;
      checked++;
      const next = lines.filter((_, at) => at !== i).join("\n");
      if (comparePreservation(source, next, faultless).preserved)
        unreported.push(`${i + 1}: ${line}`);
    }
    expect(checked).toBeGreaterThan(30);
    expect(unreported).toEqual([]);
  });

  it("once for the whole of it, not once for each thing inside", () => {
    const next = swap(/ {4}Customer \{[^}]*\}\n/, "");
    const found = codes(SHOP, next);
    expect(found).toContain("EML701 entity Customer");
    expect(found.filter((entry) => entry.includes("column"))).toEqual([]);
  });

  it("says when a new name looks like the old thing renamed", () => {
    const next = swap("string fax OPTIONAL", "string fax_number OPTIONAL");
    const issue = compareWithBase(SHOP, next).issues.find((entry) => entry.code === "EML701");
    expect(issue?.item).toBe("column Customer.fax");
    expect(issue?.hint).toContain("column Customer.fax_number is new");
    expect(issue?.baseText).toBe("string fax OPTIONAL");
  });
});

describe("a change is reported with both texts", () => {
  it.each([
    ["a column's type", "decimal total", "integer total", "column Order.total"],
    ["a modifier", "string name", "string name OPTIONAL", "column Customer.name"],
    ["a cardinality", "||--o{", "||--|{", "relationship Customer to Order (places)"],
    ["a label", "paid=Paid", "paid=Settled", "enum value OrderStatus.paid"],
    ["help", "Where the receipt is sent after payment.", "Mail.", "field Customer.email help"],
    ["a rule's condition", "total > 1000", "total > 5000", "action bigOrder/refuse when"],
    ["a rule's message", "is too large", "is huge", "action bigOrder/refuse message"],
    ["an event", "paid : pay", "paid : settle", "transition orderLife open --> paid : pay"],
    ["a node", "C[Refuse]", "C[Allow]", "node bigOrder/C"],
    ["a report's query", "sum(total)", "avg(total)", "report totals sql"],
    ["a dashboard's role", "role: clerk reports", "role: manager reports", "dashboard sales role"],
    ["a rule's event", "beforeCreate", "beforeUpdate", "rule bigOrder event"],
    ["an index", "total)\n%%rbac", "total) unique\n%%rbac", "index Order(customer_id, total)"],
  ])("%s", (_, from, to, item) => {
    const report = compareWithBase(SHOP, swap(from, to));
    expect(report.issues.map((issue) => `${issue.code} ${issue.item}`)).toEqual([`EML702 ${item}`]);
    expect(report.issues[0]?.baseText).toContain(from.split("\n")[0]);
    expect(report.issues[0]?.text).toContain(to.split("\n")[0]);
    expect(report.preserved).toBe(false);
  });

  it("a role dropped from a grant is a loss, a role added is not", () => {
    expect(codes(SHOP, swap("role:clerk|role:manager", "role:manager"))).toEqual([
      "EML701 rbac clerk on Order.read",
    ]);
    expect(
      codes(SHOP, swap("role:clerk|role:manager", "role:clerk|role:manager|role:owner"))
    ).toEqual([]);
  });
});

describe("an addition is not a change", () => {
  it.each([
    ["a column", "string fax OPTIONAL", "string fax OPTIONAL\n        string phone OPTIONAL"],
    ["an enum value", "shipped=On its way", "shipped=On its way, returned=Returned"],
    ["a placed column", "total | status", "total | status, placed_on"],
    ["a category's entity", "Order, Customer", "Order, Customer, Refund"],
    ["a dashboard's report", "open_orders, totals", "open_orders, totals, refunds"],
    ["a transition", "    shipped --> [*]", "    shipped --> [*]\n    open --> cancelled : cancel"],
    ["a clause", "event: beforeCreate", "event: beforeCreate title: Too_big"],
    [
      "a step on an existing arrow",
      "B -->|yes| C[Refuse]",
      "B -->|yes| X[Tell the manager]\n    X --> C[Refuse]",
    ],
    [
      "an entity",
      "    Customer ||--o{",
      "    Refund {\n        string id PK\n    }\n    Customer ||--o{",
    ],
  ])("%s", (_, from, to) => {
    const report = compareWithBase(SHOP, swap(from, to));
    expect(report.issues).toEqual([]);
    expect(report.counts.added).toBeGreaterThan(0);
  });
});

describe("a help text", () => {
  const help = "%%field Customer.email help: Where the receipt is sent after payment.";
  it("may gain a sentence, and may not lose a word", () => {
    expect(codes(SHOP, swap(help, `${help} Ask before changing it.`))).toEqual([]);
    expect(codes(SHOP, swap(help, help.replace(" after payment", "")))).toEqual([
      "EML702 field Customer.email help",
    ]);
  });
});

describe("an addition that takes something away is reported", () => {
  it.each([
    ["the first grant on an open operation", "%%rbac role:manager on Customer.read"],
    ["the first grant on a move that was drawn", "%%rbac role:manager on Order.pay"],
    ["read-only on an existing column", "%%field Customer.name readonly: @id@!0"],
    ["a limit on an existing column", "%%field Order.total max: 100"],
    ["fixed at create", "%%field Customer.name updatable: false"],
    ["uniqueness over existing columns", "%%index Customer(name) unique"],
  ])("%s", (_, line) => {
    const found = compareWithBase(SHOP, swap("erDiagram\n", `${line}\nerDiagram\n`)).issues;
    expect(found.map((issue) => issue.code)).toEqual(["EML703"]);
    expect(found[0]?.text).toBe(line);
  });

  it("an end where a state used to go on", () => {
    const next = swap("    shipped --> [*]", "    shipped --> [*]\n    paid --> [*]");
    expect(codes(SHOP, next).map((entry) => entry.slice(0, 6))).toEqual(["EML703"]);
  });

  it("a new flow whose buttons leave out a role that could set the status", () => {
    const base = SHOP.replace(/%%workflow orderLife[\s\S]*?shipped --> \[\*\]\n/, "");
    const drawn = (roles: string) =>
      SHOP.replace("erDiagram\n", `%%rbac role:${roles} on Order.pay\nerDiagram\n`);
    // Order has no update line, so whoever may read it could change its status: clerk and manager.
    const found = compareWithBase(base, drawn("manager")).issues.filter(
      (issue) => issue.code === "EML703"
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("had no state flow, so clerk could");
    expect(codes(base, drawn("manager|clerk")).join()).not.toContain("EML703");
  });

  it.each([
    ["on a new entity", "%%rbac role:manager on Refund.read"],
    ["for a role more on a restricted one", "%%rbac role:owner on Order.read"],
    ["on a new move", "%%rbac role:manager on Order.cancel"],
    ["that restricts nothing", "%%field Customer.name width: 20"],
  ])("not one %s", (_, line) => {
    expect(codes(SHOP, swap("erDiagram\n", `${line}\nerDiagram\n`))).toEqual([]);
  });
});

describe("a repair of an old fault is listed, not held against the enhancement", () => {
  const faulty = swap(
    "%%field Order.status enum: OrderStatus",
    "%%field Order.status enum: Missing"
  );

  it("where the base had the fault and the change clears it", () => {
    const report = compareWithBase(faulty, SHOP);
    expect(report.issues.map((issue) => `${issue.code} ${issue.item}`)).toEqual([
      "EML704 field Order.status enum",
    ]);
    expect(report.issues[0]?.repairs).toContain("EML144");
    expect(report.preserved).toBe(true);
  });

  it("where a flow or a state takes over from what started a workflow", () => {
    const base = `%%meta name: Deals
%%enum DealStatus: open, won
%%field Deal.status enum: DealStatus
%%section entity: Deal; name: Deal; help: The deal.; rows: title | status
erDiagram
    Deal {
        string id PK
        string title
        string status
    }

%%rule won on Deal event: beforeUpdate
flowchart TD
    A --> B
    %%action hand trigger-workflow when: status == "won" workflow: Handoff message: Go
    %%action keep validation-error when: title == "" message: Name it

%%workflow Handoff entity: Deal kind: saga trigger: rule
flowchart TD
    A --> B
    %%step B Formula target: x operation: set value: 1
`;
    const flow =
      "\n%%workflow DealLife entity: Deal kind: state\nstateDiagram-v2\n    [*] --> open\n    open --> won : win\n    won --> [*]\n";
    const next =
      base
        .replace("title | status", "title")
        .replace(/ {4}%%action hand.*\n/, "")
        .replace("trigger: rule", "trigger: automatic operation: UPDATE status: won") + flow;
    const repaired = compareWithBase(base, next);
    expect(repaired.preserved, formatPreservation(repaired)).toBe(true);
    expect(repaired.counts.repaired).toBe(3);

    // The same action gone with nothing bound in its place is a loss, and so is any other one.
    const unbound = base.replace(/ {4}%%action hand.*\n/, "") + flow;
    expect(codes(base, unbound)).toEqual(["EML701 action won/hand"]);
    expect(codes(base, next.replace(/ {4}%%action keep.*\n/, ""))).toContain(
      "EML701 action won/keep"
    );
  });

  it("and not where the same change repairs nothing", () => {
    const other = swap("enum: OrderStatus", "enum: Other").replace(
      "%%enum OrderStatus",
      "%%enum Other: a, b\n%%enum OrderStatus"
    );
    expect(codes(SHOP, other)).toEqual(["EML702 field Order.status enum"]);
  });

  it("and what the fixer itself does to the base is a repair", () => {
    const unnamed = SHOP.replace("%%meta name: Shop\n", "").replace("OPTIONAL", "OPTIONAL FK");
    const report = compareWithBase(unnamed, repairUntilSettled(unnamed).source);
    expect(report.preserved, formatPreservation(report)).toBe(true);
  });
});

describe("the wrong base", () => {
  it.each([
    ["an empty file", ""],
    ["prose", "Please add invoices to my shop.\n"],
    ["another model", studio],
  ])("%s says so", (_, base) => {
    expect(codes(base, SHOP)[0]).toBe("EML700 the base");
  });
});

describe("restore", () => {
  const addition =
    "    Refund {\n        string id PK\n        decimal amount\n    }\n    Customer ||--o{";

  /** Every single-line loss, put back beside an addition that has to survive. */
  it("puts back any one line, in place, and keeps the enhancement", () => {
    const lines = SHOP.split("\n");
    const failures: string[] = [];
    lines.forEach((line, i) => {
      const text = line.trim();
      // Without its brace or its diagram the rest of the file no longer parses as itself.
      if (!text || /^(\}|\w+ \{|%%meta version|erDiagram|flowchart|stateDiagram)/.test(text))
        return;
      const damaged = lines
        .filter((_, at) => at !== i)
        .join("\n")
        .replace("    Customer ||--o{", addition);
      const { source } = restoreBase(SHOP, damaged, true);
      const report = compareWithBase(SHOP, source);
      if (!report.preserved) failures.push(`${text}\n${formatPreservation(report)}`);
      if (
        i !== lines.indexOf("    Customer ||--o{ Order : places") &&
        !source.includes("Refund {")
      ) {
        failures.push(`the enhancement went with: ${text}`);
      }
    });
    expect(failures).toEqual([]);
  });

  it.each([
    ["an entity", / {4}Customer \{[^}]*\}\n/, ""],
    ["a rule and its diagram", /%%rule bigOrder[\s\S]*?too large\.\n/, ""],
    ["a workflow and its diagram", /%%workflow orderLife[\s\S]*?shipped --> \[\*\]\n/, ""],
    ["a changed condition", "total > 1000", "total > 5000"],
    ["a dropped role", "role:clerk|role:manager", "role:manager"],
    ["a dropped report in a list", "open_orders, totals help", "totals help"],
    ["a dropped placement", "customer_id, total | status", "customer_id | status"],
    ["a relabelled value", "paid=Paid", "paid=Settled"],
  ])("puts back %s", (_, from, to) => {
    const damaged = swap(from, to).replace(
      "string fax",
      "string phone OPTIONAL\n        string fax"
    );
    const { source, restored } = restoreBase(SHOP, damaged, true);
    expect(restored.length).toBeGreaterThan(0);
    expect(compareWithBase(SHOP, source).issues).toEqual([]);
    if (!String(from).includes("Customer")) expect(source).toContain("string phone OPTIONAL");
    expect(checkSource(source).errors).toBe(checkSource(SHOP).errors);
  });

  it("puts back only what is named", () => {
    const damaged = swap("total > 1000", "total > 5000").replace(
      "        string fax OPTIONAL\n",
      ""
    );
    const { source, restored } = restoreBase(SHOP, damaged, ["column Customer.fax"]);
    expect(restored).toEqual(["column Customer.fax"]);
    expect(codes(SHOP, source)).toEqual(["EML702 action bigOrder/refuse when"]);
  });

  it("returns a badly damaged CRM to one that is preserved and checks clean", () => {
    const lines = crm.split("\n");
    const damaged = lines
      .filter(
        (line, i) => !(/^%%(report|field|rbac|action|section|index)/.test(line) && i % 3 === 0)
      )
      .join("\n");
    expect(compareWithBase(crm, damaged).counts.missing).toBeGreaterThan(20);
    const { source } = restoreBase(crm, damaged, true);
    const report = compareWithBase(crm, source);
    expect(report.issues, formatPreservation(report)).toEqual([]);
    const { errors, warnings } = checkSource(source);
    expect({ errors, warnings }).toEqual({ errors: 0, warnings: 0 });
  });
});

describe("the fix-and-check loop", () => {
  it("allows twenty cycles, and stops as soon as there is nothing to repair", () => {
    expect(MAX_FIX_CYCLES).toBe(20);
    expect(repairUntilSettled(crm)).toEqual({ source: crm, fixes: [], cycles: 1 });
  });

  it("ends on a document the fixer can do nothing more for", () => {
    const broken = SHOP.replace("%%meta name: Shop\n", "");
    const { source, cycles } = repairUntilSettled(broken);
    expect(cycles).toBeGreaterThan(1);
    expect(repairUntilSettled(source).source).toBe(source);
  });
});
