# Mobile business-AI landscape — research study

Date: 2026-11-30 · Scope: what comparable mobile business systems do with AI, and what MobileAI
should learn from them. Companion to [`../production-readiness-plan.md`](../production-readiness-plan.md).

**How to read this.** Most public material on agentic mobile apps is vendor marketing. Claims below
are tagged **[doc]** (first-party technical documentation), **[news]** (independent reporting of an
announcement) or **[vendor]** (a seller's own claim, unverified). Nothing here overrides the spec or
an ADR; where it should change a decision, it is routed to the roadmap or to an ADR (P-7).

---

## 1. Comparable systems

### 1.1 Field service suites
- **Salesforce Field Service** markets "agentic" field service as shipping: a *Voice to Form*
  feature where a technician speaks and the work-order form fills itself, and native Esri ArcGIS
  maps inside the mobile app. **[vendor]** I found no documentation of whether these agentic
  features run offline. ([Salesforce blog](https://www.salesforce.com/de/blog/agentic-field-service-success/),
  [Computerwoche](https://www.computerwoche.de/article/4023387/wie-agentic-ai-den-ausendienst-umkrempelt.html))
- **ServiceNow mobile:** the search found nothing on on-device or offline agent behaviour.

**Lesson.** The incumbents lead with *voice capture into structured records* and *map context*,
not with chat. Both fit MobileAI's architecture: `VoiceChannelAdapter` already shares the runtime
(P-6), and a form-filling tool is a P-2 tool whose output lands in the outbox (I-2).

### 1.2 Logistics and driver assistants (our example domain)
| Product | What it does | Pattern worth copying |
|---|---|---|
| Truckstop **AVA** | Voice-native carrier assistant; searches and books loads by voice | **Advisory only. Nothing is booked until the driver explicitly commands it** ([FreightWaves](https://www.freightwaves.com/news/truckstop-com-launches-industrys-first-voice-native-carrier-assistant)) **[news]** |
| **DispatchTrack** Driver AI | Generates a short audio briefing before each stop, in the existing driver app | Proactive, pushed context instead of waiting for questions ([DispatchTrack](https://www.dispatchtrack.com/blog/dispatchtrack-continues-ai-portfolio-expansion-with-industry-first-driver-ai-for-automated-driver-voice-briefings/)) **[vendor]** |
| **MacroPoint** for Truckers | Agentic assistant that troubleshoots app install and permissions | Runs over **SMS/WhatsApp**, outside the app ([MacroPoint](https://macropoint.com/news/feature-alert-introducing-agentic-ai-for-smarter-macropoint-app-adoption/)) **[vendor]** |
| **HERE** AI Assistant | Natural-language navigation queries in HERE WeGo Pro (commercial vehicles) | Map and route context as a first-class source ([HERE](https://www.here.com/learn/blog/supply-chain-trends-2026)) **[vendor]** |
| Trucker Path + Acapela | AI text-to-speech in truck navigation | Speech quality matters in a cab ([FleetOwner](https://www.fleetowner.com/technology/news/55380220/rygen-schulz-logistics-trucker-path-and-transervice-drive-trucking-tech-adoption-in-automation-ai-navigation-and-freight-visibility-tools)) **[news]** |

None of these sources says whether the assistant works without a connection. **Offline grounded
answers (I-13) are a real differentiator, not table stakes.**

### 1.3 Offline and edge AI for field apps
A consultancy's series of posts (inspection, utilities, warehouse, maritime, MRO) describes running
quantized ~2B models on-device, with under 100 ms to first token on a Pixel 8 or iPhone 15. **[vendor]**
The engineering point is better supported than the benchmark: *records the AI creates offline
must sync without overwriting server-side changes, and the conflict rules have to be in the data
model before deployment*.
([Wednesday, warehouse](https://dev.to/alichherawalla/edge-ai-for-warehouse-and-logistics-operations-mobile-apps-in-2026-fixed-price-money-back-4hhd),
[maritime](https://dev.to/alichherawalla/offline-ai-for-maritime-and-shipping-fleet-mobile-apps-in-2026-fixed-price-money-back-38cd),
[field inspection](https://dev.to/alichherawalla/ai-without-the-cloud-for-field-inspection-and-utilities-mobile-apps-in-2026-fixed-price-43m))
This is exactly MobileAI's weak spot (§3).

---

## 2. On-device model stack (Android)

| Option | Shape | Fit for MobileAI |
|---|---|---|
| **Gemini Nano via AICore / ML Kit GenAI (Prompt API)** | System-managed model. AICore owns the weights, hardware acceleration and updates, so the APK carries no weights | Best where available. Google itself recommends a **cloud fallback** when Nano is unavailable on a device **[doc]** ([Gemini Nano](https://developer.android.com/ai/gemini-nano), [AICore](https://developer.android.com/ai/aicore), [on-device inference blog, Jul 2026](https://android-developers.googleblog.com/2026/07/android-on-device-inference.html)) |
| **MediaPipe LLM Inference** (`tasks-genai`) | App ships the model | Middle path; documentation is less clear than AICore's ([guide](https://dev.to/programmingcentral/beyond-the-cloud-mastering-on-device-genai-with-mediapipe-and-gemini-nano-on-android-595e)) |
| **llama.cpp / ONNX** (current plan, Qwen3-0.6B) | App ships the model and a native library | Works on any arm64 device, but it is the 2 GB budget risk (ADR-0001). `NativeModelRuntime.kt` loads `lapllm`, which is not in the repo |

Caveats: Nano has token limits and runs only on capable hardware. Third-party guides say some
AICore modes are limited to Pixel devices ([Luciq](https://www.luciq.ai/blog/android-on-device-ai-gemini-nano-guide)).
Unsourced figures (share of devices with NPUs, Nano's RAM use) were left out on purpose.

**Lesson.** A tiered `pickModel` chain matches the official guidance and keeps I-9/I-13:
**AICore Nano → llama.cpp bridge → `RemoteModel` (online) → `HeuristicModel`**. Nano also takes
the model weights out of our 2 GB budget on devices that have it.

---

## 3. Local-first sync

### 3.1 Electric is now a Databricks property; Electric Cloud is winding down
Electric announced on 2026-08-11 that it is **joining Neon at Databricks**. **Electric Cloud is
winding down**, and cloud users must self-host or move. The open-source projects (Postgres Sync,
**PGlite**, TanStack DB, Durable Streams) stay open source. **[doc/news]**
([Electric blog](https://electric.ax/blog/2026/08/11/electric-joining-databricks),
[TechTarget](https://www.techtarget.com/data-technologies/news/366649200/Databricks-Electric-acquisition-adds-embeddable-PostgreSQL),
[The New Stack](https://thenewstack.io/databricks-electric-wasm-agentic-postgres/))
→ Recorded in [ADR-0009](../../ADR/0009-electric-cloud-shutdown.md).

### 3.2 Alternatives
- **PowerSync:** syncs a subset of Postgres/MongoDB/MySQL into SQLite on the client using
  **server-side sync rules** (Electric uses client-requested *shapes*). It has a managed cloud and
  self-hosting, and publishes an Electric migration guide. **[vendor]**
  ([migration guide](https://docs.powersync.com/migration-guides/electric),
  [developer guide 2026](https://alexcloudstar.com/md/blog/local-first-software-developer-guide-2026/))
  Moving would mean leaving PGlite on the device (SQLite instead), which touches I-10 (pgvector) and
  the whole local-store adapter. That is a large change; I-1 makes it possible, but it isn't cheap.
- **Conflict strategy:** current guidance converges on **field-level last-write-wins plus
  semantic conflict flagging** for fields where a silent overwrite is wrong
  ([Smashing Magazine, May 2026](https://smashingmagazine.com/2026/05/architecture-local-first-web-development/)).
  MobileAI today does a **blind `ON CONFLICT … DO UPDATE` upsert** with no row versions, and the
  outbox stops at the first failure with no dead-letter queue.

**Lesson.** Keep Electric, self-hosted, behind the existing `SyncStore` port. The real gap is
conflict semantics, not the vendor.

---

## 4. Enterprise mobile security

- **OWASP MASVS / MASTG** is the baseline buyers audit against: eight control groups (storage,
  crypto, auth, network, platform, code, resilience) plus a **privacy** group added in v2.1, each
  testable via MASTG ([Appdome explainer](https://www.appdome.com/dev-sec-blog/owasp-masvs-explained/)).
  Primary source: the OWASP MAS project.
- **MDM expectations:** honour app configuration profiles (managed config / AppConfig), respect
  MDM restrictions, support **remote wipe of app data**, and test on an enrolled device under the
  strictest policy ([Appknox release checklist](https://www.appknox.com/blog/mobile-app-release-readiness-checklist)).
- **Encryption at rest:** keystore-backed keys are the recurring recommendation. SQLCipher is a
  common choice for SQLite. PGlite has no equivalent, so this needs a decision (ADR).
- **Release hygiene:** over-permissioned sensors and debug artefacts in production builds are the
  usual audit findings. MobileAI holds microphone and call-screening permissions, so this applies.

**Lesson.** Security is where MobileAI is furthest from production: there is **no authentication**
(the tenant is a self-asserted header), no encryption at rest and no MDM support.

---

## 5. Agent operations: observability, evals, guardrails

- **OpenTelemetry GenAI semantic conventions** are the portable transport, but they are still in
  **Development** status and the attribute names keep changing. Keep convention strings in one
  module ([Azena](https://dev.to/azena-ai/opentelemetrys-genai-semantic-conventions-are-not-stable-yet-heres-what-actually-shipped-in-2026-3mke),
  [Galileo](https://galileo.ai/blog/ai-observability-trends-2026)).
- **Production layers** cited: tracing, event capture, metrics, evaluation, guardrails, session
  correlation. Guardrail telemetry (policy denials, unsafe tool attempts, injection signals) is
  what tunes the guardrails over time.
- **Audit without PII:** record proof of the policy decision and the tool call, not the sensitive
  payload ([DZone](https://dzone.com/articles/production-ready-observability-for-analytics-agent),
  [PII-safe tracing](https://dev.to/nishilbhave/opentelemetry-genai-tracing-ai-agents-without-leaking-pii-4k20)).
- **Evals and observability are converging:** offline evals in CI, plus the same scorers run on
  production traces.

**Lesson.** MobileAI's eval gates (`eval:rag`, `eval:agent`) are ahead of most products. What it
lacks is the production side: trace IDs, metrics and audit retention.

---

## 6. Where MobileAI stands

**Already ahead of the field**
- *Propose/dispose* (I-4) and per-execution permission re-checks: the AVA "explicit command"
  pattern is half-built already.
- *Refuse when ungrounded* (I-6) with citations, and an **authority order** (I-5) that no
  competitor documents.
- *Offline as a mode* (I-13): local RAG, a business cache and disclosure. No competitor found
  documents grounded offline answers.
- CI-gated behavioural evals.

**Gaps buyers will hit first** (ranked)
1. Identity and tenant isolation: OIDC, tenant/subject from verified claims.
2. MASVS baseline + MDM (managed config, remote wipe) + encryption at rest.
3. Proof on real devices (ADR-0001 gates) and a real APK/release pipeline.
4. Sync conflict semantics and a visible "unsynced" state.
5. Observability: traces, metrics, crash reporting, audit retention.

**Product ideas from the field** (after the gaps): hands-free voice-first driver mode;
**human-confirmed write actions**; proactive per-stop briefings; an SMS/WhatsApp channel (P-6)
for drivers without the app; map/route context as a knowledge source; voice-to-form capture.
