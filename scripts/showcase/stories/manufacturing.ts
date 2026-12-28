/**
 * The manufacturing story: Ashgrove Manufacturing, which makes pumps and compressors, sells them
 * on agreements and services them under warranty. The records the English screenshots show by name
 * are written first, as shown; the rest fill the lists to the same totals.
 */
import { day, moment, type Story, sequence } from "../story";

/** Name and account number. The first is the story's customer. */
const ACCOUNTS = [
  ["Northwind Infrastructure", 1001],
  ["Aster Pharma Works", 1002],
  ["Bluepeak Mining", 1003],
  ["Ironbridge Cement", 1004],
  ["Kestrel Chemicals", 1005],
  ["Deccan Earthmovers", 1006],
  ["Cedarline Agro", 1007],
  ["Vantage Power", 1008],
  ["Saffron Textiles", 1009],
  ["Tamarind Sugar Mills", 1010],
  ["Lumen Irrigation", 1011],
  ["Summit Cold Stores", 1012],
  ["Quartz Steel", 1013],
  ["Greenfield Dairy", 1014],
  ["Silverline Paper", 1015],
  ["Pinnacle Motors", 1016],
  ["Copperleaf Ceramics", 1017],
  ["Riverstone Quarries", 1018],
  ["Marigold Food Processing", 1019],
  ["Harbourview Marine", 1020],
  ["Falcon Plant Hire", 1021],
  ["Indigo Dye Works", 1022],
  ["Orbit Construction Co", 1023],
  ["Helios Water Works", 1024],
] as const;

const EMPLOYEES = [
  "Rohan Das",
  "Nadia Shetty",
  "Leila Khan",
  "Imran Bose",
  "Sofia Fernandes",
  "Meera Nair",
  "Karthik Menon",
  "Priya Iyer",
  "Grace Joseph",
] as const;

/** Category, and the category above it: a product is named by both. The first is the pump's. */
const CATEGORIES = [
  ["Pumps", null],
  ["Compressors", "Pumps"],
  ["Drives and motors", "Pumps"],
  ["Spare parts", "Compressors"],
  ["Services", "Compressors"],
  ["Valves and sensors", "Drives and motors"],
] as const;

const PROGRAMS = [
  ["Standard 12-month warranty", "standard", 12],
  ["Extended 36-month warranty", "extended", 36],
  ["Supplier-backed motor warranty", "supplier_backed", 24],
  ["Seal campaign", "campaign", 18],
] as const;

const SUBJECTS = [
  "Pump losing pressure",
  "Noise from gearbox",
  "Request for spare impeller",
  "Motor overheating",
  "Controller shows fault code",
  "Seal leaking at inlet",
  "Flow reading is wrong",
  "Unusual vibration on compressor",
] as const;
const DESCRIPTIONS = [
  "Customer is now running on the standby unit.",
  "Started after the last service.",
  "Spare unit is in use meanwhile.",
  "Line is running at reduced output.",
  "Noticed at the start of the morning shift.",
  "Customer asked for a visit this week.",
] as const;

const FAILURES = [
  "SEAL-LEAK",
  "IMPELLER-DMG",
  "MOTOR-HEAT",
  "BEARING-WEAR",
  "SENSOR-FAULT",
] as const;
const EVENTS = ["vibration_high", "service_due", "pressure_low", "temperature_high"] as const;

export interface ManufacturingRecords {
  account: string;
  agreement: string;
  asset: string;
  case: string;
  claim: string;
  order: string;
  workOrder: string;
  /** Open cases, moved before the run history is photographed. */
  openCases: string[];
}

export async function loadManufacturing(story: Story): Promise<ManufacturingRecords> {
  const random = sequence(20261222);
  await story.empty();
  await story.showOnPhone([
    "Account",
    "Asset",
    "Order",
    "Service Case",
    "Warranty Claim",
    "Work Order",
  ]);

  const accounts = new Map<string, string>();
  // Written in name order with the story's customer fourteenth, as the English list pages it.
  const ordered = [...ACCOUNTS.slice(1, 14), ACCOUNTS[0], ...ACCOUNTS.slice(14)];
  for (const [name, number] of ordered) {
    accounts.set(
      name,
      await story.add("account", {
        name,
        account_number: `ACC-${number}`,
        account_type: "customer",
        currency: "INR",
        country: "India",
        active: true,
        created_at: moment(-174, 6),
        updated_at: moment(-174, 6),
      })
    );
  }
  const account = (name: string) => accounts.get(name) as string;
  const anyAccount = () => random.pick(ACCOUNTS)[0];

  for (const [name] of ACCOUNTS) {
    await story.add("contact", {
      account_id: account(name),
      full_name: `${random.pick(EMPLOYEES)} (${name})`,
      email: `service@${name.toLowerCase().replaceAll(" ", "")}.example.com`,
      phone: `+91 ${random.int(98100, 98999)} ${random.int(10000, 99999)}`,
      contact_role: "service",
      active: true,
    });
  }

  const employees: string[] = [];
  for (const name of EMPLOYEES) {
    employees.push(
      await story.add("employee", {
        full_name: name,
        email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
        active: true,
      })
    );
  }

  const products: string[] = [];
  const categories = new Map<string, string>();
  for (const [index, [name, parent]] of CATEGORIES.entries()) {
    const category = await story.add("product_category", {
      name,
      parent_category_id: parent ? (categories.get(parent) as string) : null,
      active: true,
    });
    categories.set(name, category);
    products.push(
      await story.add("product", {
        category_id: category,
        sku: `SKU-${1000 + index}`,
        name,
        product_type: name === "Spare parts" ? "spare_part" : "finished_good",
        unit_of_measure: "each",
        active: true,
      })
    );
  }
  const product = () => random.pick(products);

  const programs: string[] = [];
  for (const [name, type, months] of PROGRAMS) {
    programs.push(
      await story.add("warranty_program", {
        name,
        warranty_type: type,
        duration_months: months,
        usage_limit: 8000,
        parts_covered: true,
        labour_covered: type !== "campaign",
        active: true,
      })
    );
  }

  const partners: string[] = [];
  for (const [index, name] of [
    "Riverstone Quarries",
    "Lumen Irrigation",
    "Copperleaf Ceramics",
    "Greenfield Dairy",
    "Helios Water Works",
    "Northwind Infrastructure",
  ].entries()) {
    partners.push(
      await story.add("channel_partner", {
        account_id: account(name),
        partner_code: `CP-${1002 + index}`,
        tier: "gold",
        onboarded_on: day(-400 + index * 20),
        active: true,
      })
    );
  }

  // Installed assets: the story's pump first.
  const assets: { id: string; account: string }[] = [];
  for (let index = 0; index < 140; index++) {
    const first = index === 0;
    const owner = first ? "Northwind Infrastructure" : anyAccount();
    const installed = first ? -323 : -random.int(40, 700);
    assets.push({
      account: owner,
      id: await story.add("asset", {
        account_id: account(owner),
        product_id: first ? (products[0] as string) : product(),
        warranty_program_id: first ? (programs[0] as string) : random.pick(programs),
        serial_number: `SN-${1001 + index}`,
        installed_on: day(installed),
        criticality: first ? "critical" : random.pick(["critical", "high", "medium", "low"]),
        usage_reading: first ? 4180 : random.int(900, 48000),
        connected: true,
        created_at: moment(installed + 5, -110),
        updated_at: moment(installed + 5, -110 - index),
      }),
    });
  }
  const storyAsset = assets[0] as { id: string; account: string };
  const anyAsset = () => random.pick(assets);

  const cases: string[] = [];
  const openCases: string[] = [];
  for (let index = 0; index < 150; index++) {
    const first = index === 0;
    const asset = first ? storyAsset : anyAsset();
    const owner = first ? "Northwind Infrastructure" : anyAccount();
    const status = first
      ? "open"
      : index < 6
        ? (["closed", "open", "closed", "open", "open"][index - 1] as string)
        : random.pick(["open", "diagnosing", "resolved", "closed"]);
    const id = await story.add(
      "service_case",
      {
        account_id: account(owner),
        asset_id: asset.id,
        status,
        priority: first ? "critical" : random.pick(["critical", "high", "normal", "low"]),
        subject: first ? SUBJECTS[0] : (SUBJECTS[1 + ((index - 1) % 7)] as string),
        description: first
          ? "Pressure drops after an hour of running. The line is at reduced output."
          : random.pick(DESCRIPTIONS),
        created_at: moment(0, 8),
      },
      status === "closed" ? "final" : "open"
    );
    cases.push(id);
    if (!first && status === "open" && openCases.length < 3) openCases.push(id);
  }

  const workOrders: string[] = [];
  const statuses = [
    "scheduled",
    "completed",
    "in_progress",
    "draft",
    "dispatched",
    "closed",
  ] as const;
  for (let index = 0; index < 120; index++) {
    const first = index === 0;
    workOrders.push(
      await story.add(
        "work_order",
        {
          service_case_id: first ? (cases[0] as string) : random.pick(cases),
          asset_id: first ? storyAsset.id : anyAsset().id,
          status: first ? "scheduled" : random.pick(statuses),
          priority: first ? "critical" : random.pick(["critical", "high", "normal", "low"]),
          scheduled_at: first ? "2026-12-23T04:00:00Z" : moment(-random.int(0, 60), -114),
          assignee_id: first ? (employees[0] as string) : random.pick(employees),
          estimated_cost: first ? 48900 : random.int(19, 610) * 100,
          actual_cost: first ? 0 : random.int(0, 520) * 100,
          created_at: moment(0, 6),
        },
        "open"
      )
    );
  }

  const agreements: string[] = [];
  for (let index = 0; index < 36; index++) {
    const first = index === 0;
    const owner = first ? "Northwind Infrastructure" : anyAccount();
    agreements.push(
      await story.add(
        "sales_agreement",
        {
          account_id: account(owner),
          agreement_number: `SA-${1001 + index}`,
          agreement_type: first ? "mixed" : random.pick(["volume", "value", "mixed"]),
          status: first ? "active" : random.pick(["active", "approved", "submitted", "closed"]),
          start_date: day(first ? -90 : -random.int(30, 300)),
          end_date: day(first ? 275 : random.int(60, 340)),
          committed_value: first ? 4800000 : random.int(8, 62) * 100000,
          currency: "INR",
          terms: "Quarterly call-off with monthly delivery.",
          created_at: moment(-45, -354),
        },
        "open"
      )
    );
  }

  const books: string[] = [];
  for (const [name, type] of [
    ["Distributor Prices", "list"],
    ["Contract Prices", "contract"],
    ["List Prices", "service"],
  ] as const) {
    books.push(
      await story.add("price_book", {
        name,
        price_type: type,
        currency: "INR",
        effective_from: day(-200),
        active: true,
      })
    );
  }

  let storyOrder = "";
  for (let index = 0; index < 90; index++) {
    const first = index === 0;
    const owner = first ? "Northwind Infrastructure" : anyAccount();
    const ordered = first ? -6 : -(3 + Math.floor(index / 2));
    const amount = first ? 385000 : random.int(40, 900) * 1000;
    const id = await story.add(
      "order",
      {
        account_id: account(owner),
        sales_agreement_id: first ? (agreements[0] as string) : random.pick(agreements),
        price_book_id: first ? (books[0] as string) : random.pick(books),
        order_number: `SO-${1001 + index}`,
        status: first
          ? "confirmed"
          : random.pick(["submitted", "confirmed", "fulfilled", "closed", "draft"]),
        order_date: day(ordered),
        requested_date: day(ordered + 14),
        currency: "INR",
        created_at: moment(-189, -294),
      },
      "open"
    );
    // The order's total is the sum of its lines.
    const share = Math.round(amount * 0.6);
    for (const [line, value] of [share, amount - share].entries()) {
      await story.add("order_line", {
        order_id: id,
        product_id: products[line] as string,
        quantity: line + 2,
        unit_price: value / (line + 2),
        line_amount: value,
        fulfilled_quantity: 0,
      });
    }
    if (first) storyOrder = id;
  }

  let storyClaim = "";
  const claims: readonly (readonly [string, number, string, number, number])[] = [
    ["under_review", 1001, "SEAL-LEAK", 18500, -1],
    ["paid", 1055, "SEAL-LEAK", 7800, 0],
    ["submitted", 1012, "IMPELLER-DMG", 28600, -1],
    ["approved", 1019, "MOTOR-HEAT", 28600, -2],
    ["submitted", 1021, "MOTOR-HEAT", 29900, -4],
    ["paid", 1025, "BEARING-WEAR", 26500, -10],
    ["approved", 1046, "IMPELLER-DMG", 7700, -15],
    ["under_review", 1036, "SEAL-LEAK", 20800, -16],
  ];
  const taken = new Set(claims.map((claim) => claim[1]));
  const numbers = Array.from({ length: 90 }, (_, index) => 1001 + index).filter(
    (n) => !taken.has(n)
  );
  for (let index = 0; index < 70; index++) {
    const given = claims[index];
    const [status, number, code, amount, failed] = given ?? [
      random.pick(["submitted", "under_review", "approved", "paid"]),
      numbers[index - claims.length] as number,
      random.pick(FAILURES),
      random.int(60, 580) * 100,
      -random.int(18, 120),
    ];
    const first = index === 0;
    const id = await story.add(
      "warranty_claim",
      {
        asset_id: first ? storyAsset.id : anyAsset().id,
        channel_partner_id: first ? (partners[0] as string) : random.pick(partners),
        claim_number: `WC-${number}`,
        status,
        failure_date: day(failed),
        failure_code: code,
        claimed_amount: amount,
        approved_amount: status === "approved" || status === "paid" ? amount : 0,
        created_at: moment(-14, -114),
      },
      "open"
    );
    if (first) storyClaim = id;
  }

  for (let index = 0; index < 80; index++) {
    const planned = -Math.floor(index / 2);
    const status = random.pick(["planned", "dispatched", "delivered", "closed"]);
    await story.add(
      "shipment",
      {
        account_id: account(anyAccount()),
        shipment_number: `SH-${1020 + index}`,
        status,
        planned_ship_date: day(planned),
        actual_ship_date: day(planned),
        delivered_date: status === "dispatched" ? null : day(planned),
        carrier_reference: `SH-${1020 + index}`,
      },
      "open"
    );
  }

  for (let index = 0; index < 200; index++) {
    await story.add("telemetry_event", {
      asset_id: anyAsset().id,
      severity: random.pick(["info", "info", "warning", "critical"]),
      event_type: random.pick(EVENTS),
      occurred_at: moment(-Math.floor(index / 8), -114 - (index % 8) * 60),
      numeric_value: random.int(200, 600) * 100,
      payload: index % 4 === 0 ? "Reviewed with the customer." : null,
    });
  }

  const locations: string[] = [];
  for (const [name, type] of [
    ["Distributor stock - North", "partner"],
    ["Distributor stock - West", "partner"],
    ["Chennai warehouse", "warehouse"],
    ["Delhi depot", "depot"],
    ["Pune plant store", "plant"],
    ["Hyderabad service van", "depot"],
  ] as const) {
    locations.push(
      await story.add("inventory_location", { name, location_type: type, active: true })
    );
  }
  for (let index = 0; index < 90; index++) {
    await story.add("inventory_balance", {
      inventory_location_id: locations[index % locations.length] as string,
      product_id: product(),
      on_hand_quantity: random.int(1, 24),
      reserved_quantity: random.int(1, 24),
      quarantine_quantity: random.int(1, 24),
      last_counted_at: moment(-Math.floor(index / 2), -54),
    });
  }

  const forecast = await story.add("forecast_set", {
    name: "Calendar 2027 forecast",
    status: "published",
    period_start: day(10),
    period_end: day(374),
  });
  for (let month = 0; month < 8; month++) {
    await story.add("account_forecast", {
      forecast_set_id: forecast,
      account_id: account("Northwind Infrastructure"),
      product_id: products[month % products.length] as string,
      forecast_type: "run_rate",
      period_start: day(10 + month * 30),
      baseline_quantity: 40 + month * 4,
      adjusted_quantity: 44 + month * 4,
      forecast_revenue: (40 + month * 4) * 9500,
    });
  }

  return {
    account: account("Northwind Infrastructure"),
    agreement: agreements[0] as string,
    asset: storyAsset.id,
    case: cases[0] as string,
    claim: storyClaim,
    order: storyOrder,
    workOrder: workOrders[0] as string,
    openCases,
  };
}
