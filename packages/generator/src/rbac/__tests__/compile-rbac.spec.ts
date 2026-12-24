import { describe, expect, it } from "vitest";
import {
  type CompiledRbac,
  compileRbac,
  hasRbacRules,
  parseRoleExpression,
  type RbacStateMachine,
  rbacRoleNames,
} from "../index";

const ENTITIES = ["Order", "Deal", "Contact"];

/** Order's lifecycle, so transition-named directives have something to resolve against. */
const MACHINES: RbacStateMachine[] = [
  {
    entity: "Order",
    transitions: [
      { from: "[*]", to: "draft" },
      { from: "draft", to: "submitted", trigger: "submit" },
      { from: "submitted", to: "approved", trigger: "approve" },
      { from: "draft", to: "approved", trigger: "approve" },
      { from: "submitted", to: "rejected", trigger: "close won" },
      { from: "approved", to: "[*]" },
    ],
    terminal: ["approved", "rejected"],
  },
];

/** Operations only — most tests care about the CRUD half. */
const ops = (source: string, entities = ENTITIES) => compileRbac(source, entities).operations;

describe("parseRoleExpression", () => {
  it("reads a single role", () => {
    expect(parseRoleExpression("role:admin")).toEqual(["admin"]);
  });

  it("reads the spec's bare-alternation form", () => {
    expect(parseRoleExpression("role:sales|manager")).toEqual(["sales", "manager"]);
  });

  it("reads a repeated prefix, which is what people write", () => {
    expect(parseRoleExpression("role:sales|role:manager")).toEqual(["sales", "manager"]);
  });

  it("accepts a bare role name rather than failing an unambiguous directive", () => {
    expect(parseRoleExpression("admin")).toEqual(["admin"]);
  });

  it("drops empty alternatives", () => {
    expect(parseRoleExpression("role:admin||")).toEqual(["admin"]);
  });
});

describe("compileRbac", () => {
  it("compiles a directive to one rule against the physical table", () => {
    const rules = ops("%%rbac role:admin on Order.delete", ENTITIES);
    expect(rules).toEqual([
      { entity: "Order", tableName: "bus_order", operation: "delete", roles: ["admin"] },
    ]);
  });

  it("derives snake_case table names for multi-word entities", () => {
    const rules = ops("%%rbac role:admin on Order.delete", ["Order"]);
    expect(rules[0]?.tableName).toBe("bus_order");
    expect(ops("%%rbac role:a on SupportCase.read", ["SupportCase"])[0]?.tableName).toBe(
      "bus_support_case"
    );
  });

  it("expands * to every operation", () => {
    const rules = ops("%%rbac role:admin on Order.*", ENTITIES);
    expect(rules.map((r) => r.operation)).toEqual(["create", "delete", "read", "update"]);
    expect(rules.every((r) => r.roles.length === 1)).toBe(true);
  });

  it("accepts operation aliases", () => {
    expect(ops("%%rbac role:a on Order.remove").find((r) => r.entity === "Order")?.operation).toBe(
      "delete"
    );
    expect(ops("%%rbac role:a on Order.edit").find((r) => r.entity === "Order")?.operation).toBe(
      "update"
    );
    // .view resolves to "read", which also mirrors onto create/update/delete
    // (see "mirrors a read restriction" below) — find the read rule itself
    // rather than assume it sorts first.
    expect(ops("%%rbac role:a on Order.view").find((r) => r.operation === "read")?.operation).toBe(
      "read"
    );
  });

  it("merges two directives on the same pair instead of the last one winning", () => {
    // Two lines each naming a role must mean "either role", the same as `|`
    // inside one directive. Overriding would silently drop a permission the
    // author wrote down.
    const rules = ops(
      ["%%rbac role:admin on Order.delete", "%%rbac role:auditor on Order.delete"].join("\n"),
      ENTITIES
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]?.roles).toEqual(["admin", "auditor"]);
  });

  it("de-duplicates a role named twice", () => {
    const rules = ops(
      ["%%rbac role:admin on Order.delete", "%%rbac role:admin on Order.delete"].join("\n"),
      ENTITIES
    );
    expect(rules[0]?.roles).toEqual(["admin"]);
  });

  it("keeps entities separate", () => {
    const rules = ops(
      ["%%rbac role:admin on Order.delete", "%%rbac role:sales on Deal.update"].join("\n"),
      ENTITIES
    );
    expect(rules).toHaveLength(2);
    expect(rules.map((r) => r.tableName)).toEqual(["bus_deal", "bus_order"]);
  });

  it("skips a directive naming an entity the model does not declare", () => {
    const warnings: string[] = [];
    const compiled = compileRbac("%%rbac role:admin on Ghost.delete", ENTITIES, [], (m) =>
      warnings.push(m)
    );
    expect(compiled.operations).toEqual([]);
    expect(warnings[0]).toContain("unknown entity");
  });

  it("skips a name that is neither an operation nor a move", () => {
    const warnings: string[] = [];
    const compiled = compileRbac("%%rbac role:admin on Order.teleport", ENTITIES, MACHINES, (m) =>
      warnings.push(m)
    );
    expect(compiled.operations).toEqual([]);
    expect(compiled.transitions).toEqual([]);
    // The message must name both possibilities: with state machines in play,
    // "unknown operation" alone would send the author looking in one place.
    expect(warnings[0]).toContain("neither a CRUD operation");
    expect(warnings[0]).toContain("a move in Order's state machine");
  });

  it("skips a directive that names no role, which would lock everyone out", () => {
    const warnings: string[] = [];
    const compiled = compileRbac("%%rbac role: on Order.delete", ENTITIES, [], (m) =>
      warnings.push(m)
    );
    expect(compiled.operations).toEqual([]);
    expect(warnings[0]).toContain("names no role");
  });

  it("warns on a malformed directive instead of ignoring it silently", () => {
    const warnings: string[] = [];
    compileRbac("%%rbac role:admin Order.delete", ENTITIES, [], (m) => warnings.push(m));
    expect(warnings[0]).toContain("malformed");
  });

  it("ignores plain comments and other directives", () => {
    const source = [
      "%% just a note about rbac",
      '%%guard status eq "open"',
      "%%hook afterCreate on Order",
      "%%rbac role:admin on Order.delete",
    ].join("\n");
    expect(ops(source)).toHaveLength(1);
  });

  it("returns nothing for a model that declares no rbac, leaving every op open", () => {
    expect(ops("erDiagram\n  Order {\n string id PK\n }")).toEqual([]);
  });

  it("collects the distinct role names for seeding", () => {
    const compiled = compileRbac(
      ["%%rbac role:admin|manager on Order.delete", "%%rbac role:sales on Deal.update"].join("\n"),
      ENTITIES
    );
    expect(rbacRoleNames(compiled)).toEqual(["admin", "manager", "sales"]);
  });
});

describe("compileRbac — a read restriction closes the write side too", () => {
  // Restricting who may *read* an entity and leaving create/update/delete
  // silent used to mean "open to everyone" for the write side — the "open
  // unless closed" default applied per operation, with no connection to the
  // read rule beside it. An entity a model restricts for reading (payroll, a
  // security/HR audit table, clinical records) is restricted for writing too,
  // unless the model names its own, different roles for that operation.

  it("mirrors a read restriction onto create, update and delete when the model names none of them", () => {
    const rules = ops("%%rbac role:admin|auditor on Order.read", ENTITIES);
    expect(rules.map((r) => ({ operation: r.operation, roles: r.roles }))).toEqual([
      { operation: "create", roles: ["admin", "auditor"] },
      { operation: "delete", roles: ["admin", "auditor"] },
      { operation: "read", roles: ["admin", "auditor"] },
      { operation: "update", roles: ["admin", "auditor"] },
    ]);
  });

  it("never overrides a write operation the model named explicitly", () => {
    const rules = ops(
      [
        "%%rbac role:admin|auditor on Order.read",
        "%%rbac role:admin|sales on Order.create",
        "%%rbac role:admin on Order.update",
      ].join("\n"),
      ENTITIES
    );
    const byOp = Object.fromEntries(rules.map((r) => [r.operation, r.roles]));
    expect(byOp.read).toEqual(["admin", "auditor"]);
    // The author's own create/update lines win, unchanged by the mirror.
    expect(byOp.create).toEqual(["admin", "sales"]);
    expect(byOp.update).toEqual(["admin"]);
    // delete named nothing of its own, so it still mirrors read.
    expect(byOp.delete).toEqual(["admin", "auditor"]);
  });

  it("does nothing to an entity with no read restriction, same as before", () => {
    const rules = ops("%%rbac role:admin on Order.delete", ENTITIES);
    expect(rules).toEqual([
      { entity: "Order", tableName: "bus_order", operation: "delete", roles: ["admin"] },
    ]);
  });

  it("mirrors each restricted entity independently", () => {
    const rules = ops(
      ["%%rbac role:admin on Order.read", "%%rbac role:sales on Deal.update"].join("\n"),
      ENTITIES
    );
    const order = rules.filter((r) => r.entity === "Order");
    const deal = rules.filter((r) => r.entity === "Deal");
    expect(order.map((r) => r.operation).sort()).toEqual(["create", "delete", "read", "update"]);
    expect(order.every((r) => r.roles.join() === "admin")).toBe(true);
    // Deal never declared a read restriction, so it keeps exactly its own rule.
    expect(deal).toEqual([
      { entity: "Deal", tableName: "bus_deal", operation: "update", roles: ["sales"] },
    ]);
  });

  it("includes the mirrored roles in the seeded role list", () => {
    // auditor appears only on the read line; it still has to be seeded as a
    // role, because it is now also the mirrored create/update/delete grant.
    const compiled = compileRbac("%%rbac role:admin|auditor on Order.read", ENTITIES);
    expect(rbacRoleNames(compiled)).toEqual(["admin", "auditor"]);
  });
});

describe("compileRbac — moves along the status flow", () => {
  const compile = (source: string) => compileRbac(source, ENTITIES, MACHINES);

  // A record moves by an action button, along an edge the diagram draws. A move
  // an `%%rbac` line names is limited to those roles; seeded into sys_access_grant.
  it("grants a move by its event, on every edge the event labels", () => {
    const compiled = compile("%%rbac role:manager on Order.approve");
    expect(compiled.transitions).toEqual([
      {
        entity: "Order",
        tableName: "bus_order",
        transition: "approve",
        edges: [
          { from: "submitted", to: "approved" },
          { from: "draft", to: "approved" },
        ],
        roles: ["manager"],
      },
    ]);
  });

  it("reads an event written with spaces or dashes in the diagram as one token", () => {
    const compiled = compile("%%rbac role:manager on Order.close_won");
    expect(compiled.transitions[0]?.edges).toEqual([{ from: "submitted", to: "rejected" }]);
  });

  it("grants an edge the diagram did not label, named from->to", () => {
    const compiled = compile("%%rbac role:clerk on Order.draft->submitted");
    expect(compiled.transitions[0]).toMatchObject({
      transition: "draft->submitted",
      edges: [{ from: "draft", to: "submitted" }],
      roles: ["clerk"],
    });
  });

  it("grants reopen: one edge from each Final state back to Draft", () => {
    const compiled = compile("%%rbac role:sales_ops on Order.reopen");
    expect(compiled.transitions[0]).toMatchObject({
      transition: "reopen",
      edges: [
        { from: "approved", to: "draft" },
        { from: "rejected", to: "draft" },
      ],
    });
  });

  it("lets a model's own edge labelled reopen win over the lifecycle's", () => {
    const machines: RbacStateMachine[] = [
      {
        entity: "Order",
        transitions: [{ from: "resolved", to: "in_progress", trigger: "reopen" }],
        terminal: ["closed"],
      },
    ];
    const compiled = compileRbac("%%rbac role:agent on Order.reopen", ENTITIES, machines);
    expect(compiled.transitions[0]?.edges).toEqual([{ from: "resolved", to: "in_progress" }]);
    // …and Final → Draft is still grantable, named as the edge it is.
    const finalToDraft = compileRbac("%%rbac role:ops on Order.closed->draft", ENTITIES, machines);
    expect(finalToDraft.transitions[0]?.edges).toEqual([{ from: "closed", to: "draft" }]);
  });

  it("merges two lines naming one move, as | inside one line does", () => {
    const compiled = compile(
      ["%%rbac role:rep on Order.submit", "%%rbac role:manager|rep on Order.submit"].join("\n")
    );
    expect(compiled.transitions).toHaveLength(1);
    expect(compiled.transitions[0]?.roles).toEqual(["manager", "rep"]);
    expect(rbacRoleNames(compiled)).toEqual(["manager", "rep"]);
  });

  it("keeps a CRUD rule and a move side by side", () => {
    const compiled = compile(
      ["%%rbac role:admin on Order.delete", "%%rbac role:manager on Order.submit"].join("\n")
    );
    expect(compiled.operations).toHaveLength(1);
    expect(compiled.transitions).toHaveLength(1);
    expect(rbacRoleNames(compiled)).toEqual(["admin", "manager"]);
    expect(hasRbacRules(compiled)).toBe(true);
  });

  it("skips an edge the diagram does not draw", () => {
    const warnings: string[] = [];
    const compiled = compileRbac(
      "%%rbac role:x on Order.submitted->draft",
      ENTITIES,
      MACHINES,
      (m) => warnings.push(m)
    );
    expect(compiled.transitions).toEqual([]);
    expect(warnings[0]).toContain("a move in Order's state machine");
  });

  it("reports nothing declared when the model has no directives", () => {
    const compiled: CompiledRbac = compile("erDiagram");
    expect(hasRbacRules(compiled)).toBe(false);
  });

  it("cannot resolve a move when no machine is supplied", () => {
    const warnings: string[] = [];
    const compiled = compileRbac("%%rbac role:manager on Order.submit", ENTITIES, [], (m) =>
      warnings.push(m)
    );
    expect(compiled.transitions).toEqual([]);
    expect(warnings[0]).toContain("neither a CRUD operation");
  });
});
