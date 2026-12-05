---
name: admin-create
description: Create new business rules, workflows, and application dictionary items in a generated app's admin routes — via the backend API (fastest) or the browser UI. Use when asked to add a rule, process/workflow, window, tab, field, or access control to a running generated application.
---

# Creating admin items in a generated application

A generated application exposes its full admin surface at `:4001/api` (backend) and
`:4000/admin` (frontend). Three categories cover most creation tasks:

| Category | API path | UI route |
|---|---|---|
| Business rules | `POST /api/rules` | `/admin/automations` → + New rule |
| Workflows / Processes | `POST /api/workflow-definitions` | `/admin/automations` → + New workflow |
| App dictionary (window/tab/field) | `PATCH /api/sys/windows/:id` etc. | `/admin/windows/:id` |
| Access controls | `POST /api/sys/access-grants` | `/admin/access-controls` |
| System config | `PATCH /api/sys/system-config/:key` | `/admin/system-config` |

---

## 1. Creating a business rule (API — fastest)

### The JDM structure

A rule stored in `sys_rule_definitions` is a GoRules JDM graph. The
backend's `rules-engine.service` reads `action` from each output row:
- `'prevent'` → refuse the write (quoted string literal)
- `'allow'` → let it through explicitly
- `'transform'` → apply `transformData`
- `'trigger-workflow'` → start a process (use `workflowName` output too)

**Critical**: the output column must have `"field": "action"` in `outputs`,
and the value must be quoted: `"'prevent'"` not `"prevent"`.

### Minimal whole-record validation rule (input field = "")

```js
// POST to http://localhost:4001/api/rules  (requires auth cookie from browser session)
const jdm = {
  nodes: [
    {
      id: "input-1", name: "Record", type: "inputNode",
      position: { x: 80, y: 200 },
      content: { schema: JSON.stringify({ type: "object", properties: {} }) }
    },
    {
      id: "dt-1", name: "myRule", type: "decisionTableNode",
      position: { x: 340, y: 200 },
      content: {
        hitPolicy: "first",
        executionMode: "single",
        passThrough: false,
        inputs: [{ id: "i1", name: "Input", field: "" }],   // field:"" = whole-record expression
        outputs: [
          { id: "o1", name: "Action", field: "action" },
          { id: "o2", name: "Message", field: "message" }
        ],
        rules: [
          {
            _id: crypto.randomUUID(),
            i1: "blood_group == null",   // whole-record condition (zen syntax)
            o1: "'prevent'",             // MUST be quoted
            o2: "'Blood group is required'"
          }
        ]
      }
    },
    {
      id: "output-1", name: "Response", type: "outputNode",
      position: { x: 680, y: 200 }
    }
  ],
  edges: [
    { id: "e1", type: "edge", sourceId: "input-1", targetId: "dt-1" },
    { id: "e2", type: "edge", sourceId: "dt-1", targetId: "output-1" }
  ]
};

const body = {
  ruleName: "myValidationRule",          // camelCase, used as the rule identifier
  entityName: "bus_patient",             // bus_ + lowercase entity name
  operation: "ALL",                      // CREATE | UPDATE | DELETE | ALL
  jdmContent: JSON.stringify(jdm),
  isActive: true
};

// From the browser console (uses the existing session):
fetch("http://localhost:4001/api/rules", {
  method: "POST", credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
}).then(r => r.json()).then(console.log);
```

### Field-based decision table (input field = actual column name)

For per-field checks (unary cells like `>= 1000`), set `"field": "amount"` on
the input column. The cell value is then evaluated against that field's value alone.

```js
inputs: [{ id: "i1", name: "Amount", field: "amount" }],
rules: [{ _id: "r1", i1: "> 10000", o1: "'prevent'", o2: "'Amount exceeds limit'" }]
```

### Existing rules to study

After `bun run seed:admin` (or in a running app) check `sys_rule_definitions`:

```bash
psql postgresql://appwithai:password@127.0.0.1:5432/<db> \
  -c "SELECT rule_name, entity_name, operation FROM sys_rule_definitions WHERE is_active LIMIT 20;"
```

The seeded `<ENTITY> validation` rule per entity is the best reference — it uses
per-field inputs with proper field mappings. Query `jdm_content` on one to copy its structure.

---

## 2. Creating a workflow / process (API)

Workflows are stored in `sys_workflow_definitions`. The backend compiles a BPMN
XML string; use the app's own save path (`PUT /api/workflow-definitions`) which
accepts EML-shaped content and compiles it.

### Simple update-entity workflow via EML text

The easiest way is to build the workflow in the browser UI and copy the saved BPMN.
Or use the EML format which the workbench serialises and the backend accepts:

```
%%workflow patientAdmissionNotify entity: PATIENT kind: automation
%%trigger create on PATIENT
%%step 1: UpdateEntity PATIENT set status = "Active"
%%step 2: UpdateEntity ADMISSION set admitted_at = {{today}}
```

Via the workbench (browser):
1. Go to `/admin/automations` → scroll left panel → **WORKFLOWS (N)** → **+ New workflow**
2. The workbench opens with a blank step canvas
3. Set Trigger: `When PATIENT record is Created`
4. Add steps: `Update Record`, `Create Record`, `Formula`, etc.
5. Click the outer **Save** button (not the graph's cloud-upload icon — that imports JSON)

Via the API (after saving once to get the structure):
```js
// GET existing workflow to see the BPMN structure:
fetch("/api/workflow-definitions?limit=1", { credentials: "include" })
  .then(r => r.json()).then(d => console.log(d[0]?.bpmnContent));

// POST a new one:
fetch("/api/workflow-definitions", {
  method: "POST", credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "patientAdmissionNotify",
    entityName: "bus_patient",
    triggerType: "LIFECYCLE",
    operation: "CREATE",
    bpmnContent: "<xml>...</xml>",  // copy from an existing workflow
    isActive: true
  })
}).then(r => r.json()).then(console.log);
```

---

## 3. Modifying application dictionary (windows / tabs / fields)

### Change a window or tab description

```js
// Find window ID first:
fetch("/api/sys/windows?limit=100", { credentials: "include" })
  .then(r => r.json())
  .then(d => console.log(d.filter(w => w.name?.includes("PATIENT"))));

// PATCH the window:
fetch("/api/sys/windows/<id>", {
  method: "PATCH", credentials: "include",
  headers: { "Content-Type": "application/json", "If-Match": '"<version>"' },
  body: JSON.stringify({ description: "New description" })
}).then(r => r.json()).then(console.log);
```

### Change a field's label, help text, or visibility

```js
// Find the field:
fetch("/api/sys/fields?entityName=bus_patient&limit=50", { credentials: "include" })
  .then(r => r.json())
  .then(d => console.log(d.map(f => `${f.id}: ${f.fieldName} - ${f.label}`)));

// PATCH:
fetch("/api/sys/fields/<id>", {
  method: "PATCH", credentials: "include",
  headers: { "Content-Type": "application/json", "If-Match": '"<version>"' },
  body: JSON.stringify({ description: "Blood group for clinical purposes" })
}).then(r => r.json()).then(console.log);
```

---

## 4. Browser UI workflow for rules (when the API isn't enough)

### GoRules editor — key facts

- The decision table uses **CodeMirror** cells (`.cm-content` divs), not plain inputs
- **Input cells** = whole-record zen expressions when field="" (`blood_group == null`)
- **Output cells** = must be quoted strings: `'prevent'`, `'allow'`
- The Save button in the outer workbench panel (button with text "Save") saves to DB
- The cloud-upload icon (⬆) **imports** JSON — it does NOT save

### Browser automation recipe (gstack `/browse` commands)

```
# After opening a rule in the editor:
$B js "document.querySelectorAll('.cm-content')[0].click()"
$B type 'blood_group == null'          # Input condition
$B js "document.querySelectorAll('.cm-content')[1].click()"
$B type "'prevent'"                     # Output (must be quoted)
$B js "Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save').click()"
```

### After saving — verify persistence

```js
// In browser console:
fetch("/api/rules?limit=500", { credentials: "include" })
  .then(r => r.json())
  .then(d => console.log(d.filter(r => r.entityName.includes("patient")).map(r => r.ruleName)));
```

### Common failures and fixes

| Symptom | Cause | Fix |
|---|---|---|
| Rule fires but `prevent` not seen by backend | Output field="" not mapped to `action` | Update `outputs` to `[{id:"o1",field:"action"}]` |
| `prevent` stored but not quoted | zen literal vs string | Use `"'prevent'"` (double-quoted containing single-quoted) |
| Rule saved but ranRules:[] in response | Wrong `operation` (CREATE vs ALL) | Match operation to the write type |
| Input condition doesn't evaluate | Using per-field input but field="" | Set `field: "blood_group"` for field-based checks |

---

## 5. Access controls

```js
// Grant a role read access to an entity:
fetch("/api/sys/access-grants", {
  method: "POST", credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    roleId: "<role-uuid>",
    tableName: "bus_patient",
    operation: "READ"
  })
}).then(r => r.json()).then(console.log);
```

---

## Quick-start for a new validation rule (NL → API in 3 steps)

1. **Determine entity table name**: `bus_` + lowercase entity (`bus_patient`)
2. **Write the condition in zen syntax**: `field_name == null`, `amount > 10000`, `status != 'active'`
3. **POST the rule**:

```bash
curl -s -b <admin-cookie> \
  -X POST http://localhost:4001/api/rules \
  -H "Content-Type: application/json" \
  -d '{
    "ruleName": "myRule",
    "entityName": "bus_patient",
    "operation": "ALL",
    "isActive": true,
    "jdmContent": "{\"nodes\":[{\"id\":\"input-1\",\"name\":\"Record\",\"type\":\"inputNode\",\"position\":{\"x\":80,\"y\":200},\"content\":{\"schema\":\"{}\"}},{\"id\":\"dt-1\",\"name\":\"check\",\"type\":\"decisionTableNode\",\"position\":{\"x\":340,\"y\":200},\"content\":{\"hitPolicy\":\"first\",\"executionMode\":\"single\",\"passThrough\":false,\"inputs\":[{\"id\":\"i1\",\"name\":\"Input\",\"field\":\"\"}],\"outputs\":[{\"id\":\"o1\",\"name\":\"Action\",\"field\":\"action\"},{\"id\":\"o2\",\"name\":\"Message\",\"field\":\"message\"}],\"rules\":[{\"_id\":\"r1\",\"i1\":\"CONDITION_HERE\",\"o1\":\"QUOTED_ACTION_HERE\",\"o2\":\"MESSAGE_HERE\"}]}},{\"id\":\"output-1\",\"name\":\"Response\",\"type\":\"outputNode\",\"position\":{\"x\":680,\"y\":200}}],\"edges\":[{\"id\":\"e1\",\"type\":\"edge\",\"sourceId\":\"input-1\",\"targetId\":\"dt-1\"},{\"id\":\"e2\",\"type\":\"edge\",\"sourceId\":\"dt-1\",\"targetId\":\"output-1\"}]}"
  }'
```

Replace `CONDITION_HERE`, `QUOTED_ACTION_HERE` (e.g. `\\'prevent\\'`), `MESSAGE_HERE`.
