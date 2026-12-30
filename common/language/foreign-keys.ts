/**
 * Which entity each foreign key points at — the one reading.
 *
 * `patient_id` is a Patient by its name. The others are named for the part the parent plays:
 * `head_doctor_id`, `approved_by_id`, `record_id`. What one of those means depends on the entity
 * it is on, so the answer is kept for each entity. A hospital's APPOINTMENT.parent_id is an
 * earlier appointment and its DEPARTMENT.parent_id a department; one answer for both columns
 * filled the appointment's list with departments, and nothing refused it.
 *
 * Read by the checker (EML502), both generators, their sample data, the generated tests, the
 * manual and the assistant's skills. It stated the rule five times before, five ways.
 */

/** FK column names that carry no suffix but still name a person by role. */
export const PERSON_ROLE_COLUMN_NAMES = new Set([
  "assigned_to",
  "assigned_to_id",
  "author_id",
  "lab_manager_id",
  "manager_id",
  "owner_id",
  "pi_id",
  "remediation_owner",
  "remediation_owner_id",
  "user_id",
]);

/**
 * Whether a column names a person by the role they played rather than by entity:
 * `reported_by_id`, `pi_id`, `assigned_to`. There is no `ReportedBy`.
 */
export function isPersonRoleColumn(column: string): boolean {
  return (
    column.endsWith("_by") || column.endsWith("_by_id") || PERSON_ROLE_COLUMN_NAMES.has(column)
  );
}

/** Who plays a role, in order: the first of these the model declares. */
export const PERSON_ENTITIES = ["User", "Staff", "Employee"];

export interface KeyedEntity {
  name: string;
  attributes: Array<{ name: string; isForeignKey?: boolean }>;
}

/** A line of the diagram, from the parent to the entity that holds the reference. */
export interface ParentLine {
  parent: string;
  child: string;
}

const fold = (name: string) => name.toLowerCase().replace(/_/g, "");

/** For each entity, its foreign keys and the entity each one points at. One that resolves to
 * nothing is absent. */
export function foreignKeyTargets(
  entities: KeyedEntity[],
  lines: ParentLine[]
): Map<string, Map<string, string>> {
  const named = new Map(entities.map((entity) => [fold(entity.name), entity]));
  const find = (words: string) => named.get(fold(words))?.name;
  const people = PERSON_ENTITIES.map(find).find((name) => name !== undefined);

  const parentsOf = new Map<string, Set<string>>();
  for (const line of lines) {
    const parent = find(line.parent);
    const child = find(line.child);
    if (!parent || !child) continue;
    parentsOf.set(child, (parentsOf.get(child) ?? new Set()).add(parent));
  }

  return new Map(
    entities.map((entity) => {
      const targets = new Map<string, string>();
      const parents = parentsOf.get(entity.name) ?? new Set<string>();
      const spare = new Set(parents);
      const settle = (column: string, target: string | undefined) => {
        if (!target || targets.has(column)) return;
        targets.set(column, target);
        spare.delete(target);
      };
      const columns = entity.attributes
        .filter((attribute) => attribute.isForeignKey)
        .map((attribute) => attribute.name)
        .filter((column) => column.endsWith("_id") || isPersonRoleColumn(column));
      const open = (role: boolean) =>
        columns.filter((column) => !targets.has(column) && isPersonRoleColumn(column) === role);
      const stem = (column: string) => column.replace(/_id$/, "");

      // 1. The entity's name: `patient_id`. An `author_id` is an Author where there is one.
      for (const column of columns) settle(column, find(stem(column)));

      // 2. An earlier one of the same kind: `parent_id`, `parent_account_id` on an account.
      for (const column of open(false)) {
        if (/^parent(_|$)/.test(column) && parents.has(entity.name)) settle(column, entity.name);
      }

      // 3. A name that ends in an entity's: `ledger_account_id`, `head_doctor_id`. One the
      //    diagram draws a line from comes first, then the longest.
      for (const column of open(false)) {
        const words = stem(column).split("_");
        const endings = words
          .map((_, at) => find(words.slice(at).join("_")))
          .filter((name) => name !== undefined);
        settle(column, endings.find((name) => parents.has(name)) ?? endings[0]);
      }

      // 4. A parent the diagram draws and no other column accounts for: `record_id` is the
      //    MedicalRecord. A line from the entity to itself says nothing about another name.
      const other = () => [...spare].find((name) => name !== entity.name);
      for (const column of open(false)) settle(column, other());

      // 5. A role is played by the person entity, unless the diagram draws a line that no
      //    column accounts for and none from that entity: a procedure is performed by a Doctor.
      const drawn = people !== undefined && parents.has(people);
      for (const column of open(true)) settle(column, (drawn ? undefined : other()) ?? people);
      return [entity.name, targets];
    })
  );
}
