import {
  AppError, DEFAULT_EMBEDDING_MODEL,
  type AccessTokenProvider, type FieldCipher,
  type AgentDefinition, type AgentSession, type Embedder, type LanguageModel, type LocalAgentStore,
  type NativeModelBridge, type NativeSpeechBridge, type RagProfile,
  type RemoteAgentStore, type Tool,
} from "@lap/agent-domain";
import {
  type AppConfig, type Clock, type IdGen, type Logger, ConsoleLogger, Uuid7Gen, loadConfig,
  systemClock,
  withTimeout,
} from "@lap/shared-kernel";
import {
  PGliteAgentStore, PGliteBusinessCache, PGliteConversationRepository,
  PGliteKnowledgeRepository, PGliteMemoryRepository, PGliteSyncQueue, createLocalDatabase,
  type LocalDatabase,
} from "@lap/local-store";
import {
  DefaultNetworkMonitor, ElectricSyncStore, HttpSyncPusher, ProxiedShapeTransport,
} from "@lap/sync";
import {
  FallbackModel, HeuristicModel, LlamaCppModel, OnnxModel, RemoteModel,
} from "@lap/model-runtime";
import { DefaultRagService, FallbackEmbedder, HashingEmbedder, RemoteEmbedder } from "@lap/rag";
import { DefaultMemoryManager } from "@lap/memory";
import { DefaultContextManager, DefaultContextPlanner } from "@lap/context";
import {
  DefaultToolRegistry, ENTITIES_TOOL, createAppWithAITools, createShippingTools, guidePages,
} from "@lap/tools";
import { DefaultPolicyEngine, type PolicyPack } from "@lap/policies";
import { DefaultAgentRuntime, DefaultConversationStateMachine } from "@lap/agent-runtime";
import { ChatChannelAdapter, VoiceChannelAdapter } from "@lap/channels";
import { BridgeAsr, BridgeTts, EnergyVad } from "@lap/speech";
import { AGENT_PACKAGES } from "./agents.generated.js";
import { loadAgentPackage, parseAgentManifest, ragProfileOf } from "./agentPackage.js";
import { HttpRemoteAgentStore } from "./HttpRemoteAgentStore.js";
import { policyPackFor } from "./policyPack.js";
import { agentIdFor } from "./seed.js";
import { watchRecovery, withReachability } from "./reachability.js";
import { planShapeSubscriptions, type PlannableShape } from "./syncPlan.js";

export interface PlatformBridges {
  model?: NativeModelBridge | undefined;
  speech?: NativeSpeechBridge | undefined;
}

export interface BuildPlatformOptions {
  /** On-device PGlite path: a directory, `idb://name` in a WebView, or `:memory:` in tests. */
  dataDir: string;
  logger?: Logger;
  config?: AppConfig;
  env?: Record<string, string | undefined>;
  bridges?: PlatformBridges;
  clock?: Clock;
  ids?: IdGen;
  /** Test seam: inject fetch, or a transport that never touches the network. */
  fetchImpl?: typeof fetch;
  /**
   * Source of the short-lived access token the HTTP clients send (§89, ADR-0010). The host app
   * owns the login flow; leave unset for a server running AUTH_MODE=dev.
   */
  accessToken?: AccessTokenProvider;
  /**
   * ADR-0012: seals memory values, conversation text, the business cache and the outbox at rest.
   * Unset means the device stores them as-is (a browser with no native key store).
   */
  cipher?: FieldCipher;
  /** Start Electric shape subscriptions. Off by default so a device boots without a server. */
  startSync?: boolean;
  tenantId?: string;
  /**
   * Sync shape catalogue (infrastructure/electric/shapes.ts). Injected rather than imported so
   * `agent-core` stays a package and the catalogue stays the single declaration point (P-3).
   */
  shapes?: Readonly<Record<string, PlannableShape>> | undefined;
}

export interface AgentHandle {
  definition: AgentDefinition;
  runtime: DefaultAgentRuntime;
  chat: ChatChannelAdapter;
  voice?: VoiceChannelAdapter | undefined;
  ragProfile: RagProfile;
}

export interface Platform {
  config: AppConfig;
  logger: Logger;
  db: LocalDatabase;
  local: LocalAgentStore;
  sync: ElectricSyncStore;
  network: DefaultNetworkMonitor;
  embedder: Embedder;
  model: LanguageModel;
  remote: RemoteAgentStore;
  repositories: {
    memory: PGliteMemoryRepository;
    conversation: PGliteConversationRepository;
    knowledge: PGliteKnowledgeRepository;
    cache: PGliteBusinessCache;
    queue: PGliteSyncQueue;
  };
  agents: readonly AgentDefinition[];
  agent(code: string): AgentHandle;
  dispose(): Promise<void>;
}

/** §III.7 `pickModel`, with I-9's fallback wired in (ADR-0002). */
function pickModel(
  cfg: AppConfig,
  bridges: PlatformBridges,
  logger: Logger,
  fetchImpl: typeof fetch,
): LanguageModel {
  const heuristic = new HeuristicModel();
  const onFallback = (e: AppError): void =>
    logger.warn("model fell back", { kind: e.kind, error: e.message });

  if (cfg.llmProvider === "remote" || cfg.llmRuntime === "remote") {
    return new FallbackModel(
      new RemoteModel(cfg, { baseUrl: cfg.agentApiUrl, fetchImpl }),
      heuristic,
      onFallback,
    );
  }

  switch (cfg.llmRuntime) {
    case "llama.cpp":
    case "onnx": {
      const bridge = bridges.model;
      if (bridge === undefined) {
        // A device without the native runtime still serves turns from evidence (I-13).
        logger.info("no native model bridge; using the deterministic runtime", {
          runtime: cfg.llmRuntime,
        });
        return heuristic;
      }
      const native = cfg.llmRuntime === "llama.cpp"
        ? new LlamaCppModel(cfg, bridge)
        : new OnnxModel(cfg, bridge);
      return new FallbackModel(native, heuristic, onFallback);
    }
    case "heuristic":
      return heuristic;
    default:
      throw AppError.of("validation", `unsupported LLM_RUNTIME: ${String(cfg.llmRuntime)}`);
  }
}

function pickEmbedder(
  cfg: AppConfig,
  logger: Logger,
  fetchImpl: typeof fetch,
): Embedder {
  const local = new HashingEmbedder();
  if (cfg.embeddingModel === DEFAULT_EMBEDDING_MODEL) return local;
  // A non-default model must be served by the server; local hashing is the offline fallback,
  // and FallbackEmbedder reports which model actually produced each vector (I-10, ADR-0006).
  return new FallbackEmbedder(
    new RemoteEmbedder({ baseUrl: cfg.agentApiUrl, model: cfg.embeddingModel, fetchImpl }),
    local,
    (e) => logger.warn("embedder fell back to on-device hashing", { error: e.message }),
  );
}

/**
 * §III.7 — the ONLY place concrete adapters are chosen and wired. Everything else receives
 * ports via constructor injection (§0.5).
 */
export async function buildPlatform(options: BuildPlatformOptions): Promise<Platform> {
  const logger = options.logger ?? new ConsoleLogger("info");
  const cfg = options.config ?? loadConfig(options.env);
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? new Uuid7Gen(clock);
  const rawFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  const network = new DefaultNetworkMonitor("online");
  // One fetch for every HTTP client, so the header's state reflects whether the server answers.
  const fetchImpl = withReachability(rawFetch, network);

  const stopRecovery = watchRecovery(network, async () => {
    try {
      const res = await withTimeout(() => rawFetch(new URL("/health", cfg.agentApiUrl).toString()), 3_000, "reachability probe");
      return res.status < 500;
    } catch {
      return false;
    }
  });

  const embedder = pickEmbedder(cfg, logger, fetchImpl);

  const db = await createLocalDatabase(options.dataDir);
  const local = new PGliteAgentStore(db, embedder.model, options.cipher);

  const repositories = {
    memory: new PGliteMemoryRepository(local, ids, clock, embedder.model, options.cipher),
    conversation: new PGliteConversationRepository(local, ids, options.cipher),
    knowledge: new PGliteKnowledgeRepository(local, embedder.model),
    cache: new PGliteBusinessCache(local, clock, options.cipher),
    queue: new PGliteSyncQueue(local, ids, clock, options.cipher),
  };

  const remote = new HttpRemoteAgentStore({
    baseUrl: cfg.agentApiUrl,
    timeoutMs: cfg.agentApiTimeoutMs,
    fetchImpl,
    logger,
    accessToken: options.accessToken,
  });

  const sync = new ElectricSyncStore(cfg, logger, {
    // ADR-0011: a device never talks to Electric. It names a shape; the Agent API authenticates it
    // and builds the predicate from the verified tenant.
    transport: new ProxiedShapeTransport(cfg.agentApiUrl, 30_000, fetchImpl, options.accessToken),
    local,
    queue: repositories.queue,
    network,
    ...(options.cipher === undefined ? {} : { cipher: options.cipher }),
    pusher: new HttpSyncPusher(cfg.agentApiUrl, cfg.agentApiTimeoutMs, fetchImpl, options.accessToken),
  });

  const model = pickModel(cfg, options.bridges ?? {}, logger, fetchImpl);

  const definitions = new Map<string, { definition: AgentDefinition; policy: PolicyPack;
    ragProfile: RagProfile }>();

  for (const [dir, pkg] of Object.entries(AGENT_PACKAGES)) {
    try {
      const definition = loadAgentPackage(pkg.manifest);
      definitions.set(definition.code, {
        definition,
        policy: policyPackFor(definition, pkg.policy),
        ragProfile: ragProfileOf(parseAgentManifest(pkg.manifest)),
      });
    } catch (e) {
      // One bad package must not take the app down; it is logged and skipped (I-13).
      logger.error("agent package failed to load", {
        package: dir, error: AppError.from(e).message,
      });
    }
  }

  if (definitions.size === 0) {
    throw AppError.of("internal", "no agent packages could be loaded");
  }

  const handles = new Map<string, AgentHandle>();

  function agent(code: string): AgentHandle {
    const cached = handles.get(code);
    if (cached !== undefined) return cached;

    const entry = definitions.get(code);
    if (entry === undefined) throw AppError.of("not_found", `unknown agent: ${code}`);
    const { definition, policy, ragProfile } = entry;

    const tools = new DefaultToolRegistry(logger.child({ agent: code }), clock);
    const toolDeps = { remote, cache: repositories.cache, clock };
    // ADR-0014: AppWithAI tools exist for every agent, but only an agent that declares them gets them.
    for (const tool of [...createShippingTools(toolDeps), ...createAppWithAITools(toolDeps)]) {
      if (definition.tools.includes(tool.descriptor().id)) tools.register(tool as Tool);
    }

    const rag = new DefaultRagService(repositories.knowledge, embedder, {
      profile: ragProfile,
      logger,
      remote,
      network,
    });

    const memory = new DefaultMemoryManager(repositories.memory, {
      allowedScopes: definition.memoryScopes,
      memoryMaxFacts: cfg.memoryMaxFacts,
      embedder,
      remote,
      queue: repositories.queue,
      network,
      logger,
      ids,
      clock,
    });

    const planner = new DefaultContextPlanner({
      ragProfile: definition.rag.profile,
      ragSources: ragProfile.sources,
      memoryScopes: definition.memoryScopes,
      availableTools: definition.tools,
      memoryMaxFacts: cfg.memoryMaxFacts,
      ragMaxChunks: cfg.ragMaxChunks,
    });

    const context = new DefaultContextManager(
      planner, memory, rag, tools, repositories.conversation,
      {
        contextTokenBudget: cfg.contextTokenBudget,
        ragMaxChunks: cfg.ragMaxChunks,
        memoryMaxFacts: cfg.memoryMaxFacts,
        grants: definition.grants,
        network,
        logger,
        clock,
        systemPrompt: definition.systemPrompt,
        // ADR-0019: a window that is not on the phone has no help page here either.
        ...(tools.get(ENTITIES_TOOL) === undefined ? {} : {
          guidePages: (session: AgentSession, offline: boolean) =>
            guidePages(tools, session, definition.grants, offline),
        }),
      },
    );

    const policyEngine = new DefaultPolicyEngine({
      pack: policy, logger, tools: tools.list(),
    });

    const stateMachine = new DefaultConversationStateMachine(definition.systemPrompt);

    const runtime = new DefaultAgentRuntime(
      stateMachine, context, model, policyEngine, tools, memory,
      {
        conversation: repositories.conversation,
        network,
        logger: logger.child({ agent: code }),
        clock,
        ids,
        grants: definition.grants,
        greeting: definition.greeting,
        modelTimeoutMs: cfg.llmTimeoutMs,
        versions: {
          agentVersion: definition.packageVersion,
          agentTypeVersion: definition.packageVersion,
          modelVersion: model.id,
          ragVersion: definition.rag.version,
          policyVersion: definition.policies.version,
        },
      },
    );

    const speech = options.bridges?.speech;
    const handle: AgentHandle = {
      definition,
      runtime,
      chat: new ChatChannelAdapter(runtime),
      voice: speech === undefined || !definition.channels.includes("voice")
        ? undefined
        : new VoiceChannelAdapter(
          runtime, new BridgeAsr(speech), new BridgeTts(speech), new EnergyVad(), logger,
        ),
      ragProfile,
    };
    handles.set(code, handle);
    return handle;
  }

  if (options.startSync === true) {
    await startSync(
      sync, options.tenantId, options.shapes, logger,
      [...definitions.keys()].map((code) => agentIdFor(options.tenantId ?? "", code)),
    );
  }

  return {
    config: cfg,
    logger,
    db,
    local,
    sync,
    network,
    embedder,
    model,
    remote,
    repositories,
    agents: [...definitions.values()].map((d) => d.definition),
    agent,
    dispose: async () => {
      stopRecovery();
      await sync.stop();
      await sync.flushPendingChanges().catch(() => undefined);
      await local.close();
    },
  };
}

async function startSync(
  sync: ElectricSyncStore,
  tenantId: string | undefined,
  shapes: BuildPlatformOptions["shapes"],
  logger: Logger,
  agentIds: readonly string[],
): Promise<void> {
  if (tenantId === undefined) {
    logger.warn("sync requested without a tenant; skipping (I-7)");
    return;
  }
  if (shapes === undefined) {
    logger.warn("sync requested without a shape catalogue; skipping");
    return;
  }
  // Shapes are declared centrally; what to open is a pure function of the tenant and the agents
  // this device runs (Playbook P-3, I-8).
  for (const shape of planShapeSubscriptions({ tenantId, agentIds, shapes })) {
    try {
      await sync.subscribe(shape);
    } catch (e) {
      logger.warn("shape subscription failed", {
        shape: shape.name, ...(shape.agentId === undefined ? {} : { agent: shape.agentId }),
        error: AppError.from(e).message,
      });
    }
  }
}
