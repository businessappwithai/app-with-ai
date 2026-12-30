/**
 * Which entity a foreign key points at, for each entity on its own.
 *
 * One answer for a column name across the whole model gave a hospital's appointments a list of
 * departments for "earlier appointment" and its departments a doctor for "parent department".
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseModel } from "../../pipeline/parse-model";
import { entityTargets, foreignKeyTargets } from "../foreign-key-targets";

type Shape = Record<string, string[]>;
const model = (shape: Shape, lines: Array<[string, string]>) =>
  entityTargets(
    Object.entries(shape).map(([name, columns]) => ({
      name,
      attributes: columns.map((column) => ({ name: column, isForeignKey: true })),
    })),
    lines.map(([sourceEntity, targetEntity]) => ({ sourceEntity, targetEntity }))
  );

describe("where a foreign key points", () => {
  it("is the entity its name carries, or ends with", () => {
    const targets = model(
      {
        Doctor: [],
        Account: [],
        WBSNode: [],
        Entry: ["doctor_id", "ledger_account_id", "wbs_node_id"],
      },
      []
    ).get("Entry");
    expect(Object.fromEntries(targets ?? [])).toEqual({
      doctor_id: "Doctor",
      ledger_account_id: "Account",
      wbs_node_id: "WBSNode",
    });
  });

  it("is the entity itself for a parent_id with a line to itself, whatever another entity means by it", () => {
    const targets = model(
      { Department: ["parent_id"], Appointment: ["parent_id", "department_id"] },
      [
        ["Department", "Department"],
        ["Appointment", "Appointment"],
        ["Department", "Appointment"],
      ]
    );
    expect(targets.get("Department")?.get("parent_id")).toBe("Department");
    expect(targets.get("Appointment")?.get("parent_id")).toBe("Appointment");
  });

  it("is the parent no other column accounts for when the name says nothing", () => {
    const targets = model({ MedicalRecord: [], Patient: [], Vital: ["patient_id", "record_id"] }, [
      ["Patient", "Vital"],
      ["MedicalRecord", "Vital"],
    ]);
    expect(targets.get("Vital")?.get("record_id")).toBe("MedicalRecord");
  });

  it("is the person entity for a role: User, then Staff, then Employee", () => {
    const order = { Order: ["approved_by_id"] };
    expect(
      model({ Staff: [], User: [], ...order }, [])
        .get("Order")
        ?.get("approved_by_id")
    ).toBe("User");
    expect(
      model({ Employee: [], Staff: [], ...order }, [])
        .get("Order")
        ?.get("approved_by_id")
    ).toBe("Staff");
    expect(
      model({ Employee: [], ...order }, [])
        .get("Order")
        ?.get("approved_by_id")
    ).toBe("Employee");
    expect(model(order, []).get("Order")?.size).toBe(0);
  });

  it("is another parent for a role where the model draws that line and none from the person", () => {
    const shape = { User: [], Doctor: [], Procedure: ["performed_by_id"] };
    expect(
      model(shape, [["Doctor", "Procedure"]])
        .get("Procedure")
        ?.get("performed_by_id")
    ).toBe("Doctor");
    const both = model(shape, [
      ["Doctor", "Procedure"],
      ["User", "Procedure"],
    ]);
    expect(both.get("Procedure")?.get("performed_by_id")).toBe("User");
  });

  it("names a table only where the column does not", () => {
    const entities = [
      { name: "Doctor", tableName: "bus_doctor" },
      {
        name: "Visit",
        tableName: "bus_visit",
        attributes: ["doctor_id", "head_doctor_id"].map((name) => ({ name, isForeignKey: true })),
      },
    ];
    expect(foreignKeyTargets(entities, [])).toEqual([
      { table: "bus_visit", column: "head_doctor_id", target: "bus_doctor" },
    ]);
  });

  it("finds every reference of the hospital model", async () => {
    const file = path.join(
      __dirname,
      "../../../../../common/language/examples/hospital-management-system.eml.mmd"
    );
    const parsed = await parseModel(readFileSync(file, "utf8"));
    const targets = entityTargets(parsed.entities, parsed.relationships);
    const lost = parsed.entities.flatMap((entity) =>
      entity.attributes
        .filter((a) => a.isForeignKey && !targets.get(entity.name)?.has(a.name))
        .map((a) => `${entity.name}.${a.name}`)
    );
    expect(lost).toEqual([]);
    expect(targets.get("DEPARTMENT")?.get("manager_id")).toBe("EMPLOYEE");
    expect(targets.get("DEPARTMENT")?.get("head_doctor_id")).toBe("DOCTOR");
    expect(targets.get("APPOINTMENT")?.get("parent_id")).toBe("APPOINTMENT");
  });
});
