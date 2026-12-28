/**
 * The construction story: Fernhill Construction, which wins, builds and hands over buildings for
 * public and private clients. The records the English screenshots show by name are written first,
 * as shown; the rest fill the lists to the same totals.
 */
import { day, moment, type Story, sequence } from "../story";

/** The accounts the contracts and the account list name. The first is the story's client. */
const ACCOUNTS = [
  ["Riverside Municipal Council", "client"],
  ["Vantage Energy", "client"],
  ["Cedarline Schools Trust", "client"],
  ["Falcon Crane Hire", "supplier"],
  ["Lumen Data Centres", "client"],
  ["Indigo Painting Co", "subcontractor"],
  ["Riverstone Ready-Mix", "supplier"],
  ["Marigold Hotels", "client"],
  ["Harbourview Residences", "client"],
  ["Summit Lift Systems", "subcontractor"],
  ["Northwind Developments", "client"],
  ["Kestrel University", "client"],
  ["Helios Health Trust", "client"],
  ["Saffron Retail Estates", "client"],
  ["Bluepeak Logistics Parks", "client"],
  ["Silverline Plumbing", "subcontractor"],
  ["Copperleaf Joinery", "subcontractor"],
  ["Aster Scaffolding", "subcontractor"],
  ["Pinnacle Facades", "subcontractor"],
  ["Greenfield Electricals", "subcontractor"],
  ["Tamarind Earthworks", "subcontractor"],
  ["Quartz Steelworks", "supplier"],
  ["Orbit Design Partners", "consultant"],
  ["Ironbridge Building Control", "authority"],
] as const;

const TRADE_PARTNERS = [
  "Silverline Plumbing",
  "Riverstone Ready-Mix",
  "Copperleaf Joinery",
  "Aster Scaffolding",
  "Summit Lift Systems",
  "Pinnacle Facades",
  "Indigo Painting Co",
  "Falcon Crane Hire",
  "Greenfield Electricals",
  "Tamarind Earthworks",
  "Harbourview Residences",
] as const;

/** Name, number, client, type, status. Listed as the English screenshot lists them. */
const PROJECTS = [
  ["Saffron Market Arcade", 2410, "Helios Health Trust", "infrastructure", "live"],
  ["Helios Hospital Wing", 2403, "Helios Health Trust", "refurbishment", "live"],
  ["Vantage Substation", 2409, "Northwind Developments", "refurbishment", "live"],
  ["Riverside Civic Centre", 2401, "Riverside Municipal Council", "new_build", "live"],
  ["Orbit Depot Extension", 2407, "Saffron Retail Estates", "infrastructure", "live"],
  ["Cedarline Primary School", 2408, "Bluepeak Logistics Parks", "new_build", "completed"],
  ["Kestrel Science Block", 2406, "Northwind Developments", "new_build", "live"],
  ["Northwind Office Tower", 2402, "Northwind Developments", "refurbishment", "completed"],
  ["Marigold Lakeside Hotel", 2405, "Northwind Developments", "refurbishment", "live"],
  ["Ironbridge Quay Repairs", 2411, "Kestrel University", "infrastructure", "live"],
  ["Lumen Data Hall B", 2412, "Helios Health Trust", "infrastructure", "live"],
  ["Bluepeak Warehouse Phase 2", 2404, "Northwind Developments", "new_build", "completed"],
] as const;

const EMPLOYEES = [
  "Imran Bose",
  "Karthik Menon",
  "Priya Iyer",
  "Leila Khan",
  "Nadia Shetty",
  "Daniel Thomas",
  "Arjun Rao",
  "Sofia Fernandes",
  "Grace Joseph",
  "Meera Nair",
] as const;

const LOCATIONS = [
  "South elevation",
  "Basement plant room",
  "Level 1 east",
  "Level 2 west",
  "Roof deck",
  "North stair core",
  "Loading bay",
  "Gate 3 compound",
] as const;
const SITES = [
  "Kestrel campus north",
  "Northwind tower site",
  "Helios east wing",
  "Riverside plot A",
  "Marigold lakefront",
  "Bluepeak yard",
] as const;
const TRADES = [
  "Painting",
  "Concrete",
  "Scaffolding",
  "Electrical",
  "Plumbing",
  "Structural steel",
  "Earthworks",
  "Joinery",
] as const;
const RFI_SUBJECTS = [
  "Fire stopping at riser",
  "Door schedule mismatch",
  "Steel connection detail at grid C",
  "Window head flashing detail",
  "Drainage invert level",
] as const;
const QUESTIONS = [
  "Which drawing governs here?",
  "Which drawing governs here?",
  "Please confirm the level before we proceed.",
  "Can the alternative fixing be used?",
] as const;
const NOTES = [
  "Noted at the weekly coordination meeting.",
  "Raised during the morning walkround.",
  "Photographs attached to the report.",
  "Work paused in the affected area.",
  "Contractor asked to respond.",
] as const;

export interface ConstructionRecords {
  account: string;
  changeOrder: string;
  contract: string;
  dailyLog: string;
  ncr: string;
  permit: string;
  project: string;
  rfi: string;
  /** Another open request, answered before the run history is photographed. */
  otherRfi: string;
}

export async function loadConstruction(story: Story): Promise<ConstructionRecords> {
  const random = sequence(20261222);
  await story.empty();
  await story.showOnPhone([
    "Account",
    "Change Order",
    "Contract",
    "Daily Log",
    "Inspection",
    "Project",
    "RFI",
  ]);

  const coded = async (entity: string, names: readonly string[], prefix: string) => {
    const ids = new Map<string, string>();
    for (const [index, name] of names.entries()) {
      ids.set(
        name,
        await story.add(entity, { name, code: `${prefix}-${101 + index}`, active: true })
      );
    }
    return (name: string) => ids.get(name) as string;
  };
  const employee = await coded("employee", EMPLOYEES, "EMP");
  const location = await coded("location", LOCATIONS, "LOC");
  const trade = await coded("trade", TRADES, "TR");
  const names = ACCOUNTS.map(([name]) => name);
  const client = await coded("client_account", names, "CL");
  const raiser = await coded("raised_by_account", names, "RA");
  const assignee = await coded("assigned_to_account", names, "AS");
  const responsible = await coded("responsible_account", names, "RS");
  const supplierAccount = await coded("supplier_account", names, "SA");
  const manager = await coded("project_manager", EMPLOYEES, "PM");
  const anyEmployee = () => employee(random.pick(EMPLOYEES));
  const anyLocation = () => location(random.pick(LOCATIONS));
  const anyTrade = () => random.pick(TRADE_PARTNERS);

  const accounts = new Map<string, string>();
  for (const [name, role] of ACCOUNTS) {
    const first = name === "Riverside Municipal Council";
    accounts.set(
      name,
      await story.add("account", {
        name,
        party_role: role,
        type: first ? "public_sector" : "private_developer",
        tax_registration: first
          ? "27AAACR1234F1Z5"
          : `27AAAC${random.int(1000, 9999)}${random.int(10, 99)}F1Z${random.int(1, 9)}`,
        qualification_status: "approved",
        risk_rating: first ? "low" : random.pick(["low", "medium", "high"]),
        billing_address: first
          ? "12 Riverside Road, Pune"
          : `${random.int(2, 90)} Station Road, Pune`,
        created_at: moment(-27, 16),
      })
    );
  }
  const account = (name: string) => accounts.get(name) as string;

  const projects = new Map<string, string>();
  for (const [index, [name, number, owner, type, status]] of PROJECTS.entries()) {
    const first = name === "Riverside Civic Centre";
    const opportunity = await story.add("opportunity", {
      account_id: account(owner),
      name: `${name} tender`,
      stage_name: "negotiation",
      close_date: day(-260 - index * 3),
      amount: first ? 480000000 : random.int(40, 600) * 1000000,
      bid_decision: "bid",
    });
    projects.set(
      name,
      await story.add(
        "project",
        {
          name,
          project_number: `FH-${number}`,
          client_account_id: client(owner),
          opportunity_id: opportunity,
          project_type: type,
          status,
          start_date: day(first ? -240 : -random.int(40, 420)),
          finish_date: day(first ? 300 : random.int(30, 500)),
          contract_value: first ? 480000000 : random.int(40, 600) * 1000000,
          project_manager_id: manager(first ? "Leila Khan" : random.pick(EMPLOYEES)),
        },
        status === "completed" ? "final" : "open"
      )
    );
  }
  const project = (name: string) => projects.get(name) as string;
  const projectNames = PROJECTS.map((row) => row[0]);
  const anyProject = () => project(random.pick(projectNames));
  const civic = project("Riverside Civic Centre");

  const sites = new Map<string, string>();
  for (const [index, name] of SITES.entries()) {
    sites.set(
      name,
      await story.add("project_site", {
        project_id: project(projectNames[index] as string),
        name,
        site_type: "main_site",
        active: true,
      })
    );
  }
  const site = () => sites.get(random.pick(SITES)) as string;

  // Contracts: CT-1001, the civic centre's, is fifteenth as the English screen pages it.
  const contracts: { id: string; number: string }[] = [];
  const listed: readonly (readonly [string, number, string, string, number, number, number])[] = [
    ["Vantage Energy", 1014, "lump_sum", "Bluepeak Warehouse Phase 2", 0, 272, 1100000],
    ["Cedarline Schools Trust", 1013, "cost_plus", "Riverside Civic Centre", -7, 28, 36100000],
    ["Falcon Crane Hire", 1008, "remeasured", "Riverside Civic Centre", -7, 469, 42100000],
    ["Cedarline Schools Trust", 1012, "cost_plus", "Kestrel Science Block", -19, 95, 4700000],
    ["Lumen Data Centres", 1015, "lump_sum", "Vantage Substation", -36, 151, 31200000],
    ["Indigo Painting Co", 1019, "remeasured", "Kestrel Science Block", -40, 363, 5700000],
    ["Riverstone Ready-Mix", 1022, "remeasured", "Orbit Depot Extension", -44, 378, 40600000],
    ["Marigold Hotels", 1016, "remeasured", "Marigold Lakeside Hotel", -60, 231, 2800000],
    [
      "Harbourview Residences",
      1011,
      "remeasured",
      "Bluepeak Warehouse Phase 2",
      -65,
      371,
      26100000,
    ],
    ["Summit Lift Systems", 1003, "remeasured", "Helios Hospital Wing", -82, 457, 20600000],
    ["Northwind Developments", 1005, "remeasured", "Saffron Market Arcade", -83, 83, 25200000],
    ["Kestrel University", 1002, "lump_sum", "Orbit Depot Extension", -101, 114, 26600000],
    ["Riverstone Ready-Mix", 1028, "lump_sum", "Kestrel Science Block", -103, 399, 45800000],
    ["Riverstone Ready-Mix", 1010, "lump_sum", "Ironbridge Quay Repairs", -120, 300, 18400000],
    [
      "Riverside Municipal Council",
      1001,
      "lump_sum",
      "Riverside Civic Centre",
      -240,
      300,
      480000000,
    ],
  ];
  const listedNumbers = new Set(listed.map((row) => row[1]));
  const freeNumbers = Array.from({ length: 30 }, (_, index) => 1001 + index).filter(
    (n) => !listedNumbers.has(n)
  );
  for (let index = 0; index < 30; index++) {
    const given = listed[index];
    const [owner, number, type, on, start, end, value] = given ?? [
      random.pick(ACCOUNTS)[0],
      freeNumbers[index - listed.length] as number,
      random.pick(["lump_sum", "remeasured", "cost_plus"]),
      random.pick(projectNames),
      -random.int(125, 320),
      random.int(40, 420),
      random.int(10, 480) * 100000,
    ];
    contracts.push({
      number: `CT-${number}`,
      id: await story.add(
        "contract",
        {
          account_id: account(owner),
          contract_number: `CT-${number}`,
          contract_type: type,
          project_id: project(on),
          start_date: day(start),
          end_date: day(end),
          contract_value: value,
          status: "executed",
          retention_percent: 5,
          payment_terms: "30 days from certification",
        },
        "open"
      ),
    });
  }
  const contract = (number: string) => contracts.find((row) => row.number === number)?.id as string;
  const anyContract = () => random.pick(contracts).id;

  const event = await story.add(
    "change_event",
    {
      project_id: civic,
      contract_id: contract("CT-1010"),
      origin: "consultant",
      description: "Services openings moved after the structural drawings were issued.",
      notice_date: day(-60),
      potential_cost: 1850000,
      potential_days: 6,
      status: "assessing",
    },
    "open"
  );
  let changeOrder = "";
  for (let index = 0; index < 45; index++) {
    const first = index === 0;
    const status = first ? "under_review" : random.pick(["under_review", "approved", "draft"]);
    const value = first ? 1850000 : random.int(2, 90) * 10000;
    const id = await story.add(
      "change_order",
      {
        change_event_id: event,
        contract_id: first ? contract("CT-1001") : anyContract(),
        change_number: `CO-${1001 + index}`,
        reason_code: first
          ? "design_error"
          : random.pick(["client_instruction", "site_conditions", "design_error"]),
        submitted_value: value,
        approved_value: status === "approved" ? value : 0,
        time_extension_days: first ? 6 : random.int(0, 12),
        approval_date: day(first ? -53 : -random.int(1, 90)),
        status,
        created_at: moment(-53, 76),
      },
      "open"
    );
    if (first) changeOrder = id;
  }

  let dailyLog = "";
  for (let index = 0; index < 140; index++) {
    const first = index === 0;
    const id = await story.add("daily_log", {
      project_id: first ? civic : anyProject(),
      project_site_id: first ? (sites.get("Kestrel campus north") as string) : site(),
      log_date: day(-Math.floor(index / 4)),
      weather: first
        ? "Clear, 29 C"
        : random.pick(["Clear, 29 C", "Light rain", "Overcast", "Hot and dry"]),
      workforce_count: first ? 64 : random.int(18, 48),
      work_summary: first
        ? "Poured level 3 slab, bays 1 to 4."
        : random.pick([
            "First fix electrical on level 2.",
            "Steel erection continued on grid C.",
            "Excavation for drainage run complete.",
          ]),
      delay_summary: first
        ? "Crane down for half a day."
        : random.pick(["No delays.", "Rain stopped work for an hour.", "No delays."]),
      submitted_by_id: first ? employee("Imran Bose") : anyEmployee(),
      approval_status: "approved",
    });
    if (first) dailyLog = id;
  }

  const templates: string[] = [];
  for (let number = 1; number <= 25; number++) {
    templates.push(
      await story.add("checklist_template", {
        name: `Checklist template ${number}`,
        type: "quality",
        active: true,
        approval_status: "approved",
      })
    );
  }
  const civicInspection = await story.add(
    "inspection",
    {
      project_id: civic,
      inspection_type: "quality",
      checklist_template_id: templates[13] as string,
      location_id: location("Level 2 west"),
      scheduled_date: moment(-3, 316),
      inspector_id: employee("Nadia Shetty"),
      result: "fail",
      status: "completed",
    },
    "open"
  );
  for (let index = 0; index < 79; index++) {
    await story.add(
      "inspection",
      {
        project_id: anyProject(),
        inspection_type: random.pick(["quality", "quality", "safety"]),
        checklist_template_id: random.pick(templates),
        location_id: anyLocation(),
        scheduled_date: moment(-Math.floor(index / 4), 316 - (index % 4) * 60),
        inspector_id: anyEmployee(),
        result: random.pick(["pass", "conditional", "fail", "not_applicable"]),
        status: "completed",
      },
      "open"
    );
  }

  const ncr = await story.add(
    "nonconformance",
    {
      project_id: civic,
      inspection_id: civicInspection,
      ncr_number: "NCR-1001",
      description: "Reinforcement cover below specification on level 3 slab edge.",
      severity: "major",
      responsible_account_id: responsible("Copperleaf Joinery"),
      disposition: "rework",
      due_date: day(3),
      status: "open",
      created_at: moment(-177, -104),
    },
    "open"
  );
  for (let index = 1; index < 50; index++) {
    await story.add(
      "nonconformance",
      {
        project_id: anyProject(),
        ncr_number: `NCR-${1001 + index}`,
        description: random.pick(NOTES),
        severity: random.pick(["minor", "moderate", "major", "critical"]),
        responsible_account_id: responsible(anyTrade()),
        disposition: random.pick(["rework", "repair", "accept_as_is"]),
        due_date: day(random.int(-20, 30)),
        status: random.pick(["open", "verified"]),
      },
      "open"
    );
  }

  let permit = "";
  for (let index = 0; index < 60; index++) {
    const first = index === 0;
    const at = first ? 0 : -Math.floor(index / 3);
    const id = await story.add(
      "permit_to_work",
      {
        project_id: first ? civic : anyProject(),
        permit_type: first
          ? "hot_work"
          : random.pick(["hot_work", "confined_space", "work_at_height"]),
        location_id: first ? location("South elevation") : anyLocation(),
        requested_by_id: first ? employee("Karthik Menon") : anyEmployee(),
        valid_from: moment(at, -174),
        valid_to: moment(at, 426),
        control_measures: "Area barriered, fire watch posted, extinguisher at hand.",
        authorized_by_id: first ? employee("Priya Iyer") : anyEmployee(),
        status: first ? "authorised" : random.pick(["authorised", "completed"]),
        created_at: moment(-2, 136),
      },
      "open"
    );
    if (first) permit = id;
  }

  // Requests for information: the story's is first; a second open one is answered for the history.
  let rfi = "";
  let otherRfi = "";
  for (let index = 0; index < 120; index++) {
    const first = index === 0;
    const second = index === 1;
    const id = await story.add(
      "rfi",
      {
        project_id: first ? civic : anyProject(),
        rfi_number: `RFI-${1001 + index}`,
        subject: first ? "Slab opening does not match services drawing" : random.pick(RFI_SUBJECTS),
        question: first
          ? "Which drawing governs: the structural opening or the services layout?"
          : random.pick(QUESTIONS),
        raised_by_account_id: raiser(first ? "Silverline Plumbing" : anyTrade()),
        assigned_to_account_id: assignee(first ? "Copperleaf Joinery" : anyTrade()),
        due_date: day(first ? 1 : random.int(-20, 30)),
        response: "Awaiting response",
        cost_impact: first ? "Cost increase" : random.pick(["No cost impact", "Cost increase"]),
        schedule_impact: first
          ? "Possible delay"
          : random.pick(["No delay expected", "Possible delay"]),
        status: "open",
      },
      "open"
    );
    if (first) rfi = id;
    if (second) otherRfi = id;
  }

  for (let index = 0; index < 110; index++) {
    await story.add(
      "punch_item",
      {
        project_id: anyProject(),
        location_id: anyLocation(),
        trade_id: trade(random.pick(TRADES)),
        description: random.pick(NOTES),
        responsible_account_id: responsible(anyTrade()),
        priority: random.pick(["low", "normal", "high", "critical"]),
        due_date: day(random.int(-30, 90)),
        status: "open",
      },
      "open"
    );
  }

  const calendar = await story.add("fiscal_calendar", {
    name: "April to March",
    code: "FY-APR",
    active: true,
  });
  const entity = await story.add("legal_entity", {
    legal_name: "Fernhill Construction Private Limited",
    registration_number: "U45200PN2011PTC138420",
    country_code: "IN",
    functional_currency: "inr",
    fiscal_calendar_id: calendar,
    status: "operating",
  });
  const terms = await story.add("payment_terms", {
    name: "30 days from certification",
    code: "NET30",
    active: true,
  });
  const suppliers: string[] = [];
  for (const [index, name] of TRADE_PARTNERS.slice(0, 10).entries()) {
    const party = await story.add("party", { name, code: `PTY-${101 + index}`, active: true });
    suppliers.push(
      await story.add("supplier", {
        party_id: party,
        supplier_number: `S-${1001 + index}`,
        payment_terms_id: terms,
        payment_method: "bank_transfer",
        purchasing_status: "active_supplier",
        payment_status: "released",
        default_currency: "inr",
      })
    );
  }
  const orders: string[] = [];
  for (let index = 0; index < 70; index++) {
    const value = random.int(20, 590) * 100;
    orders.push(
      await story.add(
        "purchase_order",
        {
          po_number: `PO-${1001 + index}`,
          supplier_id: random.pick(suppliers),
          legal_entity_id: entity,
          project_id: anyProject(),
          order_date: day(-Math.floor(index * 1.6)),
          currency_code: "INR",
          original_value: value,
          current_value: value + random.int(0, 90) * 100,
          approval_status: "approved",
          status: "ordered",
        },
        "open"
      )
    );
  }
  for (let index = 0; index < 60; index++) {
    const planned = -Math.floor(index * 1.4);
    await story.add(
      "material_delivery",
      {
        project_id: anyProject(),
        purchase_order_id: random.pick(orders),
        supplier_account_id: supplierAccount(anyTrade()),
        delivery_reference: `MD-${1001 + index}`,
        planned_arrival: moment(planned, 316 - (index % 5) * 60),
        actual_arrival: moment(planned, 340 - (index % 5) * 60),
        inspection_status: "accepted",
        status: "delivered",
      },
      "open"
    );
  }

  for (let index = 0; index < 50; index++) {
    await story.add(
      "payment_application",
      {
        contract_id: anyContract(),
        application_number: `PA-${1001 + index}`,
        period_end: day(-Math.floor(index * 1.8) - 1),
        gross_completed: random.int(17, 594) * 100,
        stored_materials: random.int(40, 599) * 100,
        retention: random.int(18, 504) * 100,
        previous_certified: random.int(15, 599) * 100,
        status: random.pick(["approved", "under_review", "draft"]),
      },
      "open"
    );
  }

  for (let index = 0; index < 30; index++) {
    await story.add(
      "safety_incident",
      {
        project_id: anyProject(),
        incident_number: `INC-${1001 + index}`,
        incident_date: moment(-Math.floor(index * 3.8) - 1, 316 - (index % 6) * 60),
        incident_type: random.pick(["near_miss", "first_aid", "lost_time"]),
        severity: random.pick(["minor", "moderate", "major", "critical"]),
        location_id: anyLocation(),
        description: random.pick(NOTES),
        reportable: false,
        status: "investigating",
      },
      "open"
    );
  }

  return {
    account: account("Riverside Municipal Council"),
    changeOrder,
    contract: contract("CT-1001"),
    dailyLog,
    ncr,
    permit,
    project: civic,
    rfi,
    otherRfi,
  };
}
