/**
 * A hospital group on the morning the pictures are taken: three sites, their departments and
 * doctors, 180 patients, 360 appointments, the beds of eight wards and the admissions in them.
 */
import { day, moment, type Story, sequence } from "../story";

export interface HospitalRecords {
  appointment: string;
  admission: string;
  patient: string;
}

const FIRST = [
  "Arjun",
  "Aditya",
  "Divya",
  "Farhan",
  "Grace",
  "Imran",
  "Isha",
  "Joseph",
  "Kavya",
  "Karthik",
  "Lakshmi",
  "Leila",
  "Maria",
  "Meera",
  "Nadia",
  "Neha",
  "Nikhil",
  "Omar",
  "Priya",
  "Rahul",
  "Ravi",
  "Sofia",
  "Sneha",
  "Suresh",
  "Tara",
  "Vikram",
  "Vivek",
  "Aarav",
  "Ananya",
  "Deepa",
];
/** Given names of emergency contacts: not the one the patient search is about. */
const CONTACTS = FIRST.filter((name) => name !== "Aarav");
const LAST = [
  "Banerjee",
  "Fernandes",
  "Kulkarni",
  "Menon",
  "Reddy",
  "Mehta",
  "Iyer",
  "Joshi",
  "Khan",
  "Nair",
  "Rao",
  "Sharma",
  "Shetty",
  "Thomas",
  "Bose",
  "Das",
  "Gupta",
  "Kapoor",
  "Pillai",
  "Verma",
];
const BLOOD = [
  "A_POSITIVE",
  "A_NEGATIVE",
  "B_POSITIVE",
  "B_NEGATIVE",
  "AB_POSITIVE",
  "AB_NEGATIVE",
  "O_POSITIVE",
  "O_NEGATIVE",
] as const;
const STREETS = ["Station Road", "Lake View Road", "Temple Street", "Park Avenue", "Hill Road"];
const INSURERS = ["Unity Health Insurance", "Sahyadri Care", "National Health Scheme"];
const REASONS = [
  "Post-surgery review",
  "Persistent cough",
  "Follow-up on blood pressure",
  "Knee pain while climbing stairs",
  "Vaccination due",
  "Recurring headaches",
  "Review of test results",
  "Fever for three days",
];
const ADMISSION_REASONS = [
  "Observation after chest pain",
  "Planned knee replacement",
  "High fever with dehydration",
  "Monitoring after a fall",
  "Scheduled hernia repair",
  "Breathing difficulty",
];

/**
 * The people the screens are about, by record number. A number's place among the thirty given
 * names is the given name it carries.
 */
const NAMED: Record<number, string> = {
  1001: "Arjun Mehta",
  1002: "Aditya Reddy",
  1003: "Divya Fernandes",
  1007: "Isha Kulkarni",
  1008: "Joseph Nair",
  1011: "Lakshmi Thomas",
  1012: "Leila Sharma",
  1013: "Maria Bose",
  1017: "Nikhil Shetty",
  1022: "Sofia Fernandes",
  1026: "Vikram Menon",
  1028: "Aarav Rao",
  1038: "Joseph Das",
  1058: "Aarav Mehta",
  1062: "Aditya Menon",
  1068: "Joseph Fernandes",
  1088: "Aarav Bose",
  1092: "Aditya Kulkarni",
  1118: "Aarav Reddy",
  1122: "Aditya Fernandes",
  1148: "Aarav Thomas",
  1152: "Aditya Banerjee",
  1178: "Aarav Menon",
};

export async function loadHospital(story: Story): Promise<HospitalRecords> {
  await story.empty();
  const random = sequence(20261222);

  const facility: Record<string, string> = {};
  const sites = [
    ["Riverside General Hospital", "HOSPITAL", "RGH", "Pune", "MAHARASHTRA", "411001"],
    ["Northgate Diagnostic Centre", "DIAGNOSTIC_CENTRE", "NDC", "Bengaluru", "KARNATAKA", "560001"],
    ["Lakeview Clinic", "CLINIC", "LVC", "Chennai", "TAMIL_NADU", "600001"],
  ] as const;
  for (const [index, [name, type, code, city, state, postal]] of sites.entries()) {
    facility[name] = await story.add("facility", {
      facility_code: code,
      name,
      facility_type: type,
      phone: `+91 80 4100 ${2100 + index}`,
      email: `${code.toLowerCase()}@hospital.example.com`,
      address_line_1: `${12 + index} ${STREETS[index]}`,
      city,
      state,
      postal_code: postal,
      country_code: "IN",
      time_zone: "ASIA_KOLKATA",
      currency_code: "INR",
    });
  }

  const departmentNames = ["General Medicine", "Emergency Medicine", "Orthopaedics", "Paediatrics"];
  const department: Record<string, string> = {};
  for (const [site, siteId] of Object.entries(facility)) {
    for (const [index, name] of departmentNames.entries()) {
      department[`${site}/${name}`] = await story.add("department", {
        facility_id: siteId,
        department_code: `${site.slice(0, 1)}${name.slice(0, 3).toUpperCase()}-${index + 1}`,
        department_name: name,
        department_type: name.startsWith("Emergency") ? "EMERGENCY" : "CLINICAL",
      });
    }
  }

  const doctorNames = [
    "Neha Gupta",
    "Joseph Fernandes",
    "Priya Nair",
    "Leila Khan",
    "Nikhil Joshi",
    "Nadia Iyer",
    "Omar Menon",
    "Arjun Shetty",
    "Aarav Sharma",
    "Karthik Verma",
    "Divya Kulkarni",
    "Imran Pillai",
    "Aditya Reddy",
  ];
  const doctor: Record<string, string> = {};
  for (const [index, name] of doctorNames.entries()) {
    const speciality = departmentNames[index % departmentNames.length] as string;
    const employee = await story.add("employee", {
      employee_number: `EMP-${2001 + index}`,
      full_name: name,
      facility_id: facility["Riverside General Hospital"] as string,
      department_id: department[`Riverside General Hospital/${speciality}`] as string,
      designation: "Consultant",
      employment_type: "PERMANENT",
      status: "ACTIVE",
      join_date: day(-900 - index * 41),
      personal_phone: `+91 98200 ${41000 + index}`,
      emergency_contact_name: `${FIRST[index]} ${LAST[index]}`,
      emergency_contact_phone: `+91 98200 ${52000 + index}`,
    });
    doctor[name] = await story.add("doctor", {
      employee_id: employee,
      department_id: department[`Riverside General Hospital/${speciality}`] as string,
      full_name: name,
      specialization: speciality,
      doctor_type: "CONSULTANT",
      license_number: `MC-${48210 + index}`,
      medical_council: "Maharashtra Medical Council",
      license_expiry_date: day(400 + index * 11),
    });
  }

  // Thirty given names in turn, so a search for one of them finds six people.
  const patient: { id: string; name: string }[] = [];
  for (let index = 0; index < 180; index++) {
    const number = 1001 + index;
    const first = FIRST[index % FIRST.length] as string;
    const name = NAMED[number] ?? `${first} ${LAST[(index * 7 + 3) % LAST.length]}`;
    const headline = number === 1028;
    const family = name.split(" ")[1] as string;
    const id = await story.add("patient", {
      doc_status: headline ? "draft" : "final",
      medical_record_number: `MRN-${number}`,
      abha_number: `ABHA-${number}`,
      full_name: name,
      dob: headline ? "1997-09-02" : day(-random.int(2_000, 28_000)),
      gender: headline ? "FEMALE" : random.pick(["MALE", "FEMALE", "OTHER"]),
      blood_group: headline ? "B_NEGATIVE" : random.pick(BLOOD),
      contact_number: headline
        ? "+91 98661 56670"
        : `+91 9${random.int(8000, 8999)} ${random.int(10000, 99999)}`,
      email: `${first}.${family}${index}@example.com`.toLowerCase(),
      emergency_contact: headline ? "Joseph Das" : `${random.pick(CONTACTS)} ${random.pick(LAST)}`,
      emergency_contact_number: headline
        ? "+91 98448 36038"
        : `+91 9${random.int(8000, 8999)} ${random.int(10000, 99999)}`,
      address: headline ? "64 Station Road" : `${random.int(3, 90)} ${random.pick(STREETS)}`,
      insurance_provider: headline ? "Unity Health Insurance" : random.pick(INSURERS),
      policy_number: `POL-${number}`,
      is_deceased: false,
      duplicate_review_status: "CLEAR",
    });
    patient.push({ id, name });
  }
  const patientNamed = (name: string) => {
    const found = patient.find((p) => p.name === name);
    if (!found) throw new Error(`the story has no patient called ${name}`);
    return found.id;
  };

  const clinicDepartment = (site: string, index: number) =>
    department[`${site}/${departmentNames[index % departmentNames.length]}`] as string;
  const siteNames = Object.keys(facility);

  const headlineAppointments = [
    [1262, "Vikram Menon", "Neha Gupta", 0, "Orthopaedics"],
    [1278, "Sofia Fernandes", "Joseph Fernandes", 0, "General Medicine"],
    [1103, "Aarav Mehta", "Priya Nair", 1, "Emergency Medicine"],
    [1025, "Joseph Nair", "Leila Khan", 1, "Paediatrics"],
    [1102, "Divya Fernandes", "Nikhil Joshi", 1, "Emergency Medicine"],
    [1015, "Nikhil Shetty", "Nadia Iyer", 0, "Paediatrics"],
    [1353, "Maria Bose", "Omar Menon", 2, "Emergency Medicine"],
    [1118, "Isha Kulkarni", "Arjun Shetty", 0, "Emergency Medicine"],
    [1169, "Joseph Das", "Aarav Sharma", 2, "Emergency Medicine"],
    [1038, "Leila Sharma", "Karthik Verma", 2, "General Medicine"],
    [1282, "Arjun Mehta", "Divya Kulkarni", 1, "General Medicine"],
    [1030, "Joseph Fernandes", "Imran Pillai", 0, "General Medicine"],
  ] as const;
  const headlineNumbers = new Set<number>(headlineAppointments.map(([number]) => number));
  const otherNumbers = Array.from({ length: 360 }, (_, i) => 1001 + i).filter(
    (number) => !headlineNumbers.has(number)
  );

  let appointment = "";
  const appointments = [
    ...headlineAppointments.map(([number, who, by, site, ward], index) => ({
      number,
      patientId: patientNamed(who),
      doctorId: doctor[by] as string,
      site: siteNames[site] as string,
      departmentName: ward as string,
      offset: -index * 3,
    })),
    ...otherNumbers.map((number) => ({
      number,
      patientId: (random.pick(patient) as { id: string }).id,
      doctorId: doctor[random.pick(doctorNames)] as string,
      site: random.pick(siteNames),
      departmentName: random.pick(departmentNames),
      offset: random.int(-160, 20),
    })),
  ];
  for (const [index, entry] of appointments.entries()) {
    const current = index === 0;
    const status = current
      ? "CHECKED_IN"
      : entry.offset > 0
        ? random.pick(["SCHEDULED", "CONFIRMED"])
        : random.pick(["COMPLETED", "COMPLETED", "COMPLETED", "CANCELLED", "NO_SHOW"]);
    const at = current ? moment(0, -84) : moment(entry.offset, -130 + random.int(0, 24) * 5);
    const id = await story.add(
      "appointment",
      {
        appointment_number: `A-${entry.number}`,
        patient_id: entry.patientId,
        doctor_id: entry.doctorId,
        facility_id: facility[entry.site] as string,
        department_id: department[`${entry.site}/${entry.departmentName}`] as string,
        appointment_date: at,
        expected_end_at: new Date(Date.parse(at) + 30 * 60_000).toISOString(),
        appointment_type: current
          ? "PROCEDURE"
          : random.pick(["NEW_CONSULTATION", "FOLLOW_UP", "REVIEW", "DIAGNOSTIC"]),
        channel: current ? "IN_PERSON" : random.pick(["IN_PERSON", "IN_PERSON", "VIDEO"]),
        reason_for_visit: current ? "Post-surgery review" : random.pick(REASONS),
        status,
        triage_priority: current ? "MEDIUM" : random.pick(["LOW", "MEDIUM", "HIGH"]),
        requested_at: moment(Math.min(entry.offset, 0) - 6),
        checked_in_at: current ? moment(0, -95) : null,
      },
      status === "COMPLETED" || status === "CANCELLED" || status === "NO_SHOW" ? "final" : "open"
    );
    if (current) appointment = id;
  }

  const wards = [
    ["Maple Ward", "GENERAL", "ROUTINE"],
    ["Cedar Ward", "HDU", "HIGH_DEPENDENCY"],
    ["Emergency Observation", "EMERGENCY_OBSERVATION", "MONITORED"],
    ["Lotus Children's Ward", "PAEDIATRIC", "MONITORED"],
    ["Oak Surgical Ward", "GENERAL", "ROUTINE"],
    ["Teak Recovery Ward", "HDU", "HIGH_DEPENDENCY"],
    ["Jasmine Maternity Ward", "MATERNITY", "MONITORED"],
    ["Neem Medical Ward", "GENERAL", "ROUTINE"],
  ] as const;
  const ward: Record<string, string> = {};
  for (const [index, [name, type, care]] of wards.entries()) {
    ward[name] = await story.add("ward", {
      ward_code: `W-${101 + index}`,
      name,
      facility_id: facility["Riverside General Hospital"] as string,
      department_id: clinicDepartment("Riverside General Hospital", index),
      ward_type: type,
      care_level: care,
      gender_restriction: type === "PAEDIATRIC" ? "PAEDIATRIC_POLICY" : "NONE",
      licensed_capacity: 12,
      location_description: `Block ${"ABCD"[index % 4]}, floor ${1 + (index % 3)}`,
      isolation_capable: index % 2 === 0,
    });
  }

  const headlineBeds = [
    [1054, "Maple Ward", "ICU", "AVAILABLE"],
    [1075, "Maple Ward", "DAY_CARE", "AVAILABLE"],
    [1011, "Cedar Ward", "HDU", "RESERVED"],
    [1049, "Emergency Observation", "PAEDIATRIC", "RESERVED"],
    [1031, "Lotus Children's Ward", "MATERNITY", "OCCUPIED"],
    [1087, "Cedar Ward", "OBSERVATION", "AVAILABLE"],
    [1052, "Oak Surgical Ward", "GENERAL", "CLEANING"],
    [1085, "Maple Ward", "MATERNITY", "OCCUPIED"],
    [1039, "Teak Recovery Ward", "HDU", "MAINTENANCE"],
    [1028, "Maple Ward", "PAEDIATRIC", "MAINTENANCE"],
    [1004, "Jasmine Maternity Ward", "DAY_CARE", "CLEANING"],
    [1035, "Neem Medical Ward", "MATERNITY", "OCCUPIED"],
    [1070, "Oak Surgical Ward", "PAEDIATRIC", "AVAILABLE"],
  ] as const;
  const headlineBedCodes = new Set<number>(headlineBeds.map(([code]) => code));
  const beds = [
    ...headlineBeds.map(([code, where, type, status]) => ({
      code,
      where: where as string,
      type: type as string,
      status: status as string,
    })),
    ...Array.from({ length: 96 }, (_, i) => 1001 + i)
      .filter((code) => !headlineBedCodes.has(code))
      .map((code) => ({
        code,
        where: (wards[code % wards.length] as (typeof wards)[number])[0] as string,
        type: random.pick(["GENERAL", "GENERAL", "HDU", "ICU", "OBSERVATION"]),
        status: random.pick([
          "AVAILABLE",
          "AVAILABLE",
          "OCCUPIED",
          "OCCUPIED",
          "RESERVED",
          "CLEANING",
        ]),
      })),
  ];
  for (const bed of beds) {
    await story.add(
      "bed",
      {
        bed_code: `B-${bed.code}`,
        ward_id: ward[bed.where] as string,
        room_number: `B-${bed.code}`,
        bed_type: bed.type,
        status: bed.status,
        is_isolation_capable: random.next() < 0.6,
        has_oxygen: random.next() < 0.75,
        has_monitoring: random.next() < 0.6,
      },
      "open"
    );
  }

  let admission = "";
  const admissionNumbers = [
    1011,
    1006,
    ...Array.from({ length: 98 }, (_, i) => 1001 + i).filter((n) => n !== 1011 && n !== 1006),
  ];
  for (const number of admissionNumbers) {
    const current = number === 1006;
    const site = current ? "Lakeview Clinic" : random.pick(siteNames);
    const departmentName = current ? "General Medicine" : random.pick(departmentNames);
    const patientId = current
      ? patientNamed("Lakshmi Thomas")
      : (random.pick(patient) as { id: string }).id;
    const by = current ? "Aditya Reddy" : random.pick(doctorNames);
    const offset = current ? 0 : -random.int(1, 120);
    const status = current
      ? "REQUESTED"
      : random.pick(["ADMITTED", "DISCHARGED", "DISCHARGED", "AUTHORIZED"]);
    const lifecycle = status === "DISCHARGED" ? "final" : "open";
    const encounter = await story.add(
      "encounter",
      {
        encounter_number: `E-${number}`,
        patient_id: patientId,
        facility_id: facility[site] as string,
        department_id: department[`${site}/${departmentName}`] as string,
        doctor_id: doctor[by] as string,
        encounter_type: "INPATIENT",
        status: status === "DISCHARGED" ? "COMPLETED" : "IN_PROGRESS",
        started_at: moment(offset, -180),
        chief_complaint: current ? "Chest pain" : random.pick(ADMISSION_REASONS),
        arrival_mode: random.pick(["WALK_IN", "AMBULANCE", "REFERRAL"]),
      },
      lifecycle
    );
    const id = await story.add(
      "admission",
      {
        admission_number: `A-${number}`,
        patient_id: patientId,
        encounter_id: encounter,
        facility_id: facility[site] as string,
        department_id: department[`${site}/${departmentName}`] as string,
        doctor_id: doctor[by] as string,
        admission_type: current
          ? "EMERGENCY"
          : random.pick(["ELECTIVE", "EMERGENCY", "OBSERVATION", "DAY_CARE"]),
        status,
        admission_reason: current ? "Observation after chest pain" : random.pick(ADMISSION_REASONS),
        admitted_at: status === "ADMITTED" || status === "DISCHARGED" ? moment(offset) : null,
        discharged_at: status === "DISCHARGED" ? moment(offset + 1) : null,
      },
      lifecycle
    );
    if (current) admission = id;
  }

  return { appointment, admission, patient: patientNamed("Aarav Rao") };
}
