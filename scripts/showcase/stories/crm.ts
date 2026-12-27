/**
 * The sales and service CRM story: Meridian Sensing Ltd, which sells and supports fleet and cold
 * chain sensing. The records the English screenshots show by name are written first, as shown.
 */
import { day, moment, type Story, sequence } from "../story";

const FIRST = [
  "Sofia",
  "Aditya",
  "Pooja",
  "Leila",
  "Ananya",
  "Kavya",
  "Aarav",
  "Arjun",
  "James",
  "Omar",
  "Ravi",
  "Neha",
  "Meera",
  "Farhan",
  "Sneha",
  "Nadia",
  "Imran",
  "Grace",
  "Nikhil",
  "Priya",
] as const;
const LAST = [
  "Kapoor",
  "Kulkarni",
  "Pillai",
  "Bose",
  "Verma",
  "Menon",
  "Thomas",
  "Banerjee",
  "Fernandes",
  "Rao",
  "Khan",
  "Joshi",
  "Mehta",
  "Reddy",
  "Iyer",
] as const;
const PROSPECTS = ["Aurora", "Bright", "Crown", "Eastgate", "Fernhill", "Golden"] as const;
const TRADES = ["Carriers", "Labs", "Mart", "Foods", "Traders", "Cargo", "Works"] as const;

/** Name, industry, annual revenue, employees. The first is the story's account. */
const ACCOUNTS = [
  ["Northwind Logistics", "logistics", 640000000, 900],
  ["Vantage Financial", "finance", 410000000, 520],
  ["Silverline Media", "other", 120000000, 180],
  ["Lumen Education Trust", "education", 90000000, 240],
  ["Greenfield Agritech", "manufacturing", 210000000, 310],
  ["Marigold Retail Group", "retail", 580000000, 1400],
  ["Cedarline Construction", "other", 330000000, 610],
  ["Orbit Foods", "retail", 270000000, 430],
  ["Harbourview Shipping", "logistics", 720000000, 1100],
  ["Falcon Security Services", "other", 150000000, 700],
  ["Meridian Telecom", "technology", 860000000, 1800],
  ["Saffron Hotels", "hospitality", 190000000, 520],
  ["Quartz Analytics", "technology", 80000000, 120],
  ["Summit Cold Chain", "logistics", 240000000, 350],
  ["Kestrel Health Systems", "healthcare", 510000000, 980],
  ["Bluepeak Software", "technology", 130000000, 210],
  ["Ironbridge Engineering", "manufacturing", 380000000, 640],
  ["Helios Manufacturing", "manufacturing", 690000000, 1250],
  ["Riverstone Energy", "government", 440000000, 560],
  ["Aster Pharma Retail", "healthcare", 230000000, 390],
  ["Beacon Transport", "logistics", 170000000, 260],
  ["Palmgrove Resorts", "hospitality", 140000000, 330],
  ["Sterling Instruments", "manufacturing", 110000000, 190],
  ["Coral Municipal Services", "government", 260000000, 480],
] as const;

/** The contacts the case list names, by account. */
const CONTACTS: Record<string, readonly [string, string]> = {
  "Northwind Logistics": ["Sneha", "Reddy"],
  "Quartz Analytics": ["Nadia", "Joshi"],
  "Helios Manufacturing": ["Ravi", "Thomas"],
  "Bluepeak Software": ["Omar", "Fernandes"],
  "Riverstone Energy": ["Nadia", "Pillai"],
  "Aster Pharma Retail": ["Meera", "Kulkarni"],
  "Lumen Education Trust": ["Leila", "Rao"],
  "Falcon Security Services": ["Farhan", "Mehta"],
  "Orbit Foods": ["Sneha", "Thomas"],
  "Vantage Financial": ["Neha", "Khan"],
};

const CAMPAIGNS = [
  ["Festive Season Offer", "Mid-market Sales", "email", "cancelled", -39, 233, 2750000, 2160000],
  ["Retail Expo Stand", "Finance", "webinar", "planned", -48, 136, 880000, 2330000],
  [
    "Product Update Newsletter",
    "Mid-market Sales",
    "webinar",
    "cancelled",
    -49,
    209,
    1130000,
    1600000,
  ],
  ["Fleet Owners Roadshow", "Mid-market Sales", "event", "planned", -75, 48, 2730000, 2190000],
  ["Cold Chain Summit", "Marketing", "other", "planned", -148, 401, 1700000, 3000000],
  ["Partner Launch Week", "Customer Service", "event", "paused", -169, 421, 600000, 2980000],
  [
    "Warehouse Automation Guide",
    "Mid-market Sales",
    "webinar",
    "completed",
    -256,
    281,
    1560000,
    1630000,
  ],
  [
    "Renewal Reminder Series",
    "Customer Service",
    "advertising",
    "paused",
    -268,
    416,
    2740000,
    820000,
  ],
  ["Spring Logistics Webinar", "Finance", "email", "planned", -278, 394, 310000, 2550000],
  ["Customer Referral Drive", "Mid-market Sales", "webinar", "paused", -337, 83, 2840000, 430000],
] as const;

/** Account, what is being sold, number, stage, amount, close date from the story day. */
const OPPORTUNITIES = [
  ["Northwind Logistics", "fleet rollout", 1001, "negotiation", 1850000, 52],
  ["Vantage Financial", "pilot", 1095, "discovery", 340000, 77],
  ["Silverline Media", "fleet rollout", 1028, "prospecting", 285000, 85],
  ["Lumen Education Trust", "cold chain monitoring", 1157, "proposal", 450000, 85],
  ["Greenfield Agritech", "warehouse sensors", 1162, "negotiation", 1150000, 45],
  ["Silverline Media", "cold chain monitoring", 1057, "prospecting", 430000, 45],
  ["Marigold Retail Group", "pilot", 1131, "proposal", 350000, 55],
  ["Cedarline Construction", "fleet rollout", 1053, "negotiation", 930000, 11],
  ["Orbit Foods", "warehouse sensors", 1120, "qualification", 350000, 84],
  ["Harbourview Shipping", "warehouse sensors", 1128, "closed_won", 820000, -48],
  ["Marigold Retail Group", "support renewal", 1123, "negotiation", 550000, 83],
  ["Falcon Security Services", "support renewal", 1022, "prospecting", 1165000, 39],
  ["Meridian Telecom", "fleet rollout", 1069, "discovery", 735000, 47],
] as const;

const OFFERS = [
  "fleet rollout",
  "pilot",
  "cold chain monitoring",
  "warehouse sensors",
  "support renewal",
] as const;
const STAGES = [
  "prospecting",
  "qualification",
  "discovery",
  "proposal",
  "negotiation",
  "closed_won",
  "closed_lost",
] as const;
const PROBABILITY: Record<(typeof STAGES)[number], number> = {
  prospecting: 10,
  qualification: 25,
  discovery: 40,
  proposal: 60,
  negotiation: 75,
  closed_won: 100,
  closed_lost: 0,
};

const SUBJECTS = [
  ["Follow up after demo", "Questions after the product demonstration.", "question"],
  ["Send revised quote", "Quantities changed since the last quote.", "request"],
  ["Book installation visit", "Needs a date for fitting at the depot.", "request"],
  ["Call to confirm requirements", "Wants a call before the next review.", "question"],
  ["Device replacement", "One sensor is damaged and needs replacing.", "incident"],
  ["Invoice amount query", "The billed quantity differs from the order.", "complaint"],
  ["Request to add five vehicles", "Customer is adding five vehicles to the fleet.", "request"],
  ["Tracker not reporting location", "Vehicle stopped showing on the map.", "problem"],
] as const;
/** The cases the English list starts with: account, number, subject, priority, origin. */
const CASES = [
  ["Quartz Analytics", 1035, 0, "critical", "social"],
  ["Helios Manufacturing", 1031, 1, "low", "email"],
  ["Bluepeak Software", 1137, 2, "critical", "social"],
  ["Riverstone Energy", 1058, 3, "high", "chat"],
  ["Aster Pharma Retail", 1046, 4, "low", "phone"],
  ["Helios Manufacturing", 1057, 2, "low", "phone"],
  ["Lumen Education Trust", 1108, 5, "critical", "social"],
  ["Falcon Security Services", 1102, 6, "critical", "phone"],
  ["Riverstone Energy", 1036, 3, "medium", "email"],
  ["Lumen Education Trust", 1017, 7, "critical", "social"],
  ["Orbit Foods", 1007, 7, "critical", "email"],
  ["Vantage Financial", 1101, 6, "low", "phone"],
] as const;

/** The records the screenshots open. */
export interface CrmRecords {
  lead: string;
  opportunity: string;
  case: string;
  account: string;
  invoice: string;
  quote: string;
}

export async function loadCrm(story: Story): Promise<CrmRecords> {
  const records: Partial<CrmRecords> = {};
  const random = sequence(20261222);
  await story.empty();
  await story.showOnPhone(["Account", "Campaign", "Case", "Contact", "Lead", "Opportunity"]);

  const tenant = await story.add("tenant", {
    name: "Meridian Sensing Ltd",
    code: "MSL",
    region: "India",
    currency: "INR",
    timezone: "Asia/Kolkata",
    active: true,
  });

  const units = new Map<string, string>();
  for (const [name, code] of [
    ["Finance", "FIN"],
    ["Marketing", "MKT"],
    ["Customer Service", "CS"],
    ["Mid-market Sales", "MMS"],
  ] as const) {
    units.set(
      name,
      await story.add("business_unit", { tenant_id: tenant, name, code, active: true })
    );
  }
  const unit = (name: string) => units.get(name) as string;

  const users = new Map<string, string>();
  for (const [name, role, home] of [
    ["Imran Pillai", "sales_rep", "Mid-market Sales"],
    ["Nadia Iyer", "sales_manager", "Mid-market Sales"],
    ["Nikhil Joshi", "sales_rep", "Mid-market Sales"],
    ["Grace Kapoor", "service_agent", "Customer Service"],
    ["Priya Menon", "marketing_manager", "Marketing"],
    ["Arjun Rao", "finance_manager", "Finance"],
  ] as const) {
    users.set(
      name,
      await story.add("user", {
        tenant_id: tenant,
        business_unit_id: unit(home),
        full_name: name,
        email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
        role,
        active: true,
      })
    );
  }
  const user = (name: string) => users.get(name) as string;
  const sellers = ["Imran Pillai", "Nadia Iyer", "Nikhil Joshi"] as const;

  const territories = new Map<string, string>();
  for (const [name, region] of [
    ["West India", "West"],
    ["South India", "South"],
    ["North India", "North"],
  ] as const) {
    territories.set(
      name,
      await story.add("territory", {
        business_unit_id: unit("Mid-market Sales"),
        name,
        region,
        active: true,
      })
    );
  }

  const campaigns = new Map<string, string>();
  for (const [name, home, type, status, start, end, budget, cost] of CAMPAIGNS) {
    campaigns.set(
      name,
      await story.add(
        "campaign",
        {
          business_unit_id: unit(home),
          name,
          campaign_type: type,
          status,
          start_date: day(start),
          end_date: day(end),
          budget,
          actual_cost: cost,
        },
        status === "cancelled" || status === "completed" ? "final" : "open"
      )
    );
  }

  const accounts = new Map<string, string>();
  for (const [index, [name, industry, revenue, employees]] of ACCOUNTS.entries()) {
    const slug = name.toLowerCase().replaceAll(" ", "");
    const lead = index === 0;
    accounts.set(
      name,
      await story.add("account", {
        tenant_id: tenant,
        business_unit_id: unit(lead ? "Finance" : "Mid-market Sales"),
        name,
        account_number: `ACC-${1001 + index}`,
        account_type: "customer",
        industry,
        website: `https://www.${slug}.example.com`,
        phone: lead
          ? "+91 98454 66843"
          : `+91 ${random.int(98000, 98999)} ${random.int(10000, 99999)}`,
        annual_revenue: revenue,
        employees,
        territory_id: territories.get(
          lead ? "South India" : random.pick(["West India", "South India", "North India"])
        ) as string,
        billing_address: lead
          ? "7 Harbour Street, Chennai"
          : `${random.int(2, 90)} Station Road, Pune`,
        shipping_address: lead
          ? "Depot 3, Peenya, Bengaluru"
          : `Unit ${random.int(1, 40)}, Industrial Estate, Pune`,
        description: lead ? "Decision expected after the budget review." : null,
      })
    );
  }
  const account = (name: string) => accounts.get(name) as string;

  const contacts = new Map<string, string>();
  for (const [name] of ACCOUNTS) {
    const [first, last] = CONTACTS[name] ?? [random.pick(FIRST), random.pick(LAST)];
    contacts.set(
      name,
      await story.add("contact", {
        account_id: account(name),
        first_name: first,
        last_name: last,
        email: `${first}.${last}@example.com`.toLowerCase(),
        do_not_call: false,
        email_opt_out: false,
      })
    );
  }

  const phone = () => `+91 ${random.int(98100, 98999)} ${random.int(10000, 99999)}`;
  const leads: readonly (readonly [string, string, string, string, string, string])[] = [
    ["Sofia", "Kapoor", "Aurora Carriers", "outbound", "hot", "+91 98813 36262"],
    ["Aditya", "Kulkarni", "Eastgate Labs", "other", "warm", "+91 98909 11906"],
    ["Pooja", "Pillai", "Fernhill Mart", "referral", "cold", "+91 98352 69399"],
    ["Leila", "Bose", "Bright Carriers", "partner", "warm", "+91 98506 53763"],
    ["Ananya", "Pillai", "Bright Foods", "inbound_call", "cold", "+91 98529 27570"],
    ["Pooja", "Verma", "Fernhill Foods", "partner", "warm", "+91 98571 73621"],
    ["Kavya", "Menon", "Fernhill Traders", "event", "hot", "+91 98987 26354"],
    ["Aarav", "Menon", "Crown Cargo", "campaign", "cold", "+91 98827 70136"],
    ["Arjun", "Thomas", "Crown Traders", "campaign", "hot", "+91 98558 52866"],
    ["James", "Banerjee", "Crown Works", "referral", "hot", "+91 98579 51245"],
    ["Omar", "Pillai", "Aurora Traders", "campaign", "warm", "+91 98391 20384"],
    ["Sofia", "Banerjee", "Bright Mart", "inbound_call", "hot", "+91 98146 86197"],
    ["Ravi", "Fernandes", "Golden Traders", "inbound_call", "hot", "+91 98146 87423"],
  ];
  const SOURCES = [
    "web",
    "referral",
    "partner",
    "event",
    "inbound_call",
    "outbound",
    "campaign",
    "other",
  ];
  for (let index = 0; index < 160; index++) {
    const given = leads[index];
    const [first, last, company, source, rating, number] = given ?? [
      random.pick(FIRST),
      random.pick(LAST),
      `${random.pick(PROSPECTS)} ${random.pick(TRADES)}`,
      random.pick(SOURCES),
      random.pick(["hot", "warm", "cold"]),
      phone(),
    ];
    const headline = index === 0;
    const id = await story.add(
      "lead",
      {
        tenant_id: tenant,
        first_name: first,
        last_name: last,
        company,
        email: `${first}.${last}${index < leads.length ? "" : index}@example.com`.toLowerCase(),
        phone: number,
        source,
        rating,
        status: headline || given ? "new" : random.pick(["new", "contacted", "qualified"]),
        owner_id: user(headline ? "Nikhil Joshi" : random.pick(sellers)),
        campaign_id: campaigns.get(
          headline ? "Partner Launch Week" : random.pick(CAMPAIGNS)[0]
        ) as string,
        description: headline
          ? "Asked for a demo of temperature monitoring for 40 vehicles."
          : null,
      },
      "open"
    );
    if (headline) records.lead = id;
  }

  const opportunities = new Map<number, string>();
  const used = new Set<number>(OPPORTUNITIES.map((row) => row[2]));
  const numbers = Array.from({ length: 180 }, (_, index) => 1001 + index).filter(
    (n) => !used.has(n)
  );
  const addOpportunity = async (
    name: string,
    offer: string,
    number: number,
    stage: (typeof STAGES)[number],
    amount: number,
    close: number
  ) => {
    const headline = number === 1001;
    const closed = stage === "closed_won" || stage === "closed_lost";
    opportunities.set(
      number,
      await story.add(
        "opportunity",
        {
          account_id: account(name),
          name: `${name} – ${offer}`,
          opportunity_number: `OPP-${number}`,
          stage,
          amount,
          expected_close_date: day(close),
          actual_close_date: closed ? day(close) : null,
          probability: PROBABILITY[stage],
          owner_id: user(headline ? "Imran Pillai" : random.pick(sellers)),
          campaign_id: campaigns.get(
            headline ? "Customer Referral Drive" : random.pick(CAMPAIGNS)[0]
          ) as string,
          territory_id: territories.get(
            headline ? "West India" : random.pick(["West India", "South India", "North India"])
          ) as string,
          currency: "INR",
          loss_reason: stage === "closed_lost" ? "Budget withdrawn." : null,
          description: headline
            ? "Pilot on the Pune depot went well. Customer wants all 120 vehicles."
            : null,
        },
        closed ? "final" : "open"
      )
    );
  };
  for (const [name, offer, number, stage, amount, close] of OPPORTUNITIES) {
    await addOpportunity(name, offer, number, stage, amount, close);
  }
  for (const number of numbers) {
    const stage = random.pick(STAGES);
    const closed = stage === "closed_won" || stage === "closed_lost";
    await addOpportunity(
      random.pick(ACCOUNTS)[0],
      random.pick(OFFERS),
      number,
      stage,
      random.int(32, 240) * 5000,
      closed ? -random.int(5, 120) : random.int(8, 95)
    );
  }

  const queue = await story.add("service_queue", {
    name: "General Support",
    business_unit_id: unit("Customer Service"),
  });
  const entitlement = await story.add("entitlement", {
    account_id: account("Northwind Logistics"),
    name: "Entitlement 20",
    support_level: "premium",
    start_date: day(-200),
    end_date: day(165),
    active: true,
  });

  const addCase = async (
    name: string,
    number: number,
    subject: string,
    description: string,
    type: string,
    priority: string,
    origin: string,
    status: string
  ) => {
    const headline = number === 1001;
    const id = await story.add(
      "case",
      {
        account_id: account(name),
        contact_id: contacts.get(name) as string,
        case_number: `CS-${number}`,
        subject,
        description,
        priority,
        origin,
        status,
        case_type: type,
        owner_id: user("Grace Kapoor"),
        service_queue_id: queue,
        entitlement_id: headline ? entitlement : null,
        reported_at: headline ? moment(0, -180) : moment(-random.int(1, 90)),
      },
      status === "closed" ? "final" : "open"
    );
    if (headline) records.case = id;
  };
  await addCase(
    "Northwind Logistics",
    1001,
    "Temperature alerts arriving late",
    "Alerts from two refrigerated vehicles reach the depot 20 minutes late.",
    "question",
    "high",
    "web",
    "working"
  );
  for (const [name, number, subject, priority, origin] of CASES) {
    const [title, description, type] = SUBJECTS[subject] as (typeof SUBJECTS)[number];
    await addCase(name, number, title, description, type, priority, origin, "new");
  }
  const taken = new Set<number>([1001, ...CASES.map((row) => row[1])]);
  for (let number = 1002; taken.size < 150; number++) {
    if (taken.has(number)) continue;
    taken.add(number);
    const [title, description, type] = random.pick(SUBJECTS);
    await addCase(
      random.pick(ACCOUNTS)[0],
      number,
      title,
      description,
      type,
      random.pick(["low", "medium", "high", "critical"]),
      random.pick(["phone", "email", "web", "chat", "social", "partner"]),
      random.pick(["new", "triaged", "working", "waiting_customer", "resolved", "closed"])
    );
  }

  const priceBook = await story.add("price_book", {
    name: "Partner Price Book",
    currency: "INR",
    active: true,
    effective_from: day(-265),
  });

  // Ninety quotes; an order is raised on each, and the invoices are raised on the orders.
  const orders: { id: string; account: string }[] = [];
  for (let index = 0; index < 90; index++) {
    const number = 1001 + index;
    const headline = index === 0;
    // QT-1082 is the order the story's overdue invoice was raised on.
    const name = headline || number === 1082 ? "Northwind Logistics" : random.pick(ACCOUNTS)[0];
    const status = headline
      ? "submitted"
      : random.pick(["draft", "submitted", "approved", "accepted"]);
    const quote = await story.add(
      "quote",
      {
        opportunity_id: opportunities.get(headline ? 1001 : 1001 + index) as string,
        account_id: account(name),
        quote_number: `QT-${number}`,
        status,
        quote_date: day(headline ? -1 : -random.int(10, 120)),
        valid_until: day(headline ? 29 : random.int(5, 60)),
        total_amount: headline ? 519200 : random.int(20, 200) * 5000,
        currency: "INR",
        price_book_id: priceBook,
        owner_id: user(headline ? "Nadia Iyer" : random.pick(sellers)),
        terms: "Payment within 30 days of invoice.",
      },
      status === "accepted" ? "final" : "open"
    );
    if (headline) records.quote = quote;
    orders.push({
      account: name,
      id: await story.add("sales_order", {
        account_id: account(name),
        quote_id: quote,
        order_number: `SO-${number}`,
        order_date: day(-random.int(5, 100)),
        status: "confirmed",
        currency: "INR",
      }),
    });
  }

  for (let index = 0; index < 110; index++) {
    const headline = index === 0;
    const order = headline ? orders[81] : random.pick(orders);
    if (!order) throw new Error("the story has fewer orders than its invoices need");
    const status = headline ? "overdue" : random.pick(["issued", "paid", "partially_paid"]);
    const total = headline ? 236000 : random.int(12, 240) * 5000;
    const due = headline ? -9 : random.int(5, 30);
    const invoice = await story.add(
      "invoice",
      {
        sales_order_id: order.id,
        account_id: account(order.account),
        invoice_number: `INV-${1001 + index}`,
        issue_date: day(headline ? -77 : -random.int(10, 80)),
        due_date: day(due),
        total_amount: total,
        status,
      },
      status === "paid" ? "final" : "open"
    );
    if (headline) records.invoice = invoice;
    // What is still owed is calculated from the payments, so the paid invoices have theirs.
    if (status === "paid" || status === "partially_paid") {
      await story.add("payment", {
        invoice_id: invoice,
        amount: status === "paid" ? total : total * 0.6,
        payment_date: day(-random.int(1, 9)),
        method: "bank_transfer",
        reference: `PAY-${1001 + index}`,
        status: "settled",
      });
    }
  }
  records.account = account("Northwind Logistics");
  records.opportunity = opportunities.get(1001) as string;
  return records as CrmRecords;
}
