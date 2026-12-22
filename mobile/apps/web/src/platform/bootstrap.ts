import type {
  AccessTokenProvider, AgentDefinition, DeviceKeyProvider, NativeModelBridge, NativeSpeechBridge,
} from "@lap/agent-domain";
import { buildPlatform, seedDevice, selectAgents, AgentRouter, type Platform } from "@lap/agent-core";
import { ConsoleLogger, loadConfig, withTimeout, type AppConfig } from "@lap/shared-kernel";
import { SHAPES } from "../../../../infrastructure/electric/shapes.js";
import { attachBrowserNetwork } from "@lap/sync";
import type { DefaultNetworkMonitor } from "@lap/sync";
import { WebCryptoFieldCipher, sealExistingRows } from "@lap/local-store";
import { installNativeBridge, nativeAuth, nativeDeviceKeys, type NativeRecognitionHandlers } from "./nativeBridge.js";
import { openDeviceCipher, signOutAndWipe, type DeviceEncryption, type SignOutReport } from "./deviceEncryption.js";

/** Injected by the Android shell (`window.__LAP_ENV__`) or by index.html for browser dev. */
declare global {
  interface Window {
    __LAP_ENV__?: Record<string, string | undefined>;
    /**
     * Native capabilities, promise-shaped by `installNativeBridge` (Part II §59).
     *
     * The probes past `speechAvailable` are optional because a test double — or an older shell —
     * may provide only part of the surface, and a missing probe must read as "not available"
     * rather than throw.
     */
    LapNative?: {
      modelAvailable: () => boolean;
      modelGenerate: (request: string) => Promise<string>;
      speechAvailable: () => boolean;
      asrAvailable?: () => boolean;
      ttsAvailable?: () => boolean;
      asrTranscribe: (pcmBase64: string) => Promise<string>;
      ttsSpeak: (text: string) => Promise<string>;
      ttsCancel: () => void;
      /** The number of a call the shell just screened, handed over once (Part II §137). */
      pendingCaller?: () => string;
      /** Streaming recognition (Part II §56); absent in a plain browser. */
      speechRecognitionAvailable?: () => boolean;
      startRecognition?: (languageTag: string, handlers: NativeRecognitionHandlers) => void;
      stopRecognition?: () => void;
      cancelRecognition?: () => void;
    };
  }
}

/** The device's tenant. In production this comes from sign-in (Part II §89). */
export const DEMO_TENANT = "11111111-1111-7111-8111-111111111111";

/** Who is signed in. Absent in a browser or a build with no issuer, where the demo tenant is used. */
export interface DeviceIdentity {
  tenantId: string;
  accessToken: AccessTokenProvider;
  /** ADR-0015: a browser key when there is no native key store (default: the shell's). */
  keys?: DeviceKeyProvider;
  /** ADR-0015: ends the session this identity came from (default: the shell's sign-out). */
  signOut?: () => Promise<void>;
}

export interface DeviceContext {
  /** The tenant this device's data belongs to (Part II §89). */
  tenantId: string;
  platform: Platform;
  router: AgentRouter;
  /** The agents this deployment offers (ADR-0015: `ENABLED_AGENTS`), in picker order. */
  agents: readonly AgentDefinition[];
  /** The agent the chat opens on (ADR-0015: `DEFAULT_AGENT`, else the first enabled). */
  defaultAgent: string;
  agentIds: Record<string, string>;
  config: AppConfig;
  /** ADR-0012: whether sensitive columns are sealed on this device, and why not if they are not. */
  encryption: DeviceEncryption;
  /**
   * Whether there is a session or a key to end: in the Android shell, or signed in to an AppWithAI
   * application in a browser (ADR-0015). A plain dev browser has nothing to wipe.
   */
  canSignOut: boolean;
  /**
   * Ends the session and wipes this device: sign out, destroy the data key, delete the database
   * (ADR-0012, ADR-0013). Resolves with what was and was not done; the caller reloads.
   */
  signOutAndWipe(): Promise<SignOutReport>;
}

/**
 * Part II §58–60, §78 — application bootstrap on the device.
 *
 * Everything the agent needs is created here and nowhere else: PGlite opens against IndexedDB,
 * the agent packages are installed, their knowledge is embedded locally, and only then is the UI
 * allowed to ask a question. The app is usable at this point with no server reachable (I-13).
 */
export async function bootstrapDevice(
  onProgress?: (message: string) => void,
  identity?: DeviceIdentity,
): Promise<DeviceContext> {
  const tenantId = identity?.tenantId ?? DEMO_TENANT;
  // Wrap the Android bridge (if present) before anything probes for native capabilities.
  installNativeBridge();

  const env = window.__LAP_ENV__ ?? {};
  const config = loadConfig(env);
  const logger = new ConsoleLogger(config.logLevel);

  // ADR-0012: the key comes from the Android Keystore through the bridge. Without one the device
  // still works, stores unsealed, and reports it; it never fails to start over a key (I-13).
  const deviceKeys = identity?.keys ?? nativeDeviceKeys();
  const encryption = await openDeviceCipher(deviceKeys, (keys) => new WebCryptoFieldCipher(keys), logger);

  onProgress?.("Opening local database…");
  const platform = await buildPlatform({
    ...(encryption.cipher === undefined ? {} : { cipher: encryption.cipher }),
    // idb:// persists the device database across app launches (Part II §4.1).
    // One database per tenant when someone is signed in: logical isolation (I-7) is already
    // enforced by every query, this keeps two people's data in separate stores as well.
    dataDir: env["LAP_DATA_DIR"] ?? (identity === undefined ? "idb://lap-agent" : `idb://lap-agent-${tenantId}`),
    config,
    logger,
    tenantId,
    ...(identity === undefined ? {} : { accessToken: identity.accessToken }),
    shapes: SHAPES,
    startSync: env["LAP_START_SYNC"] === "true",
    ...(nativeModelBridge() === undefined && nativeSpeechBridge() === undefined
      ? {}
      : {
        bridges: {
          ...(nativeModelBridge() === undefined ? {} : { model: nativeModelBridge() }),
          ...(nativeSpeechBridge() === undefined ? {} : { speech: nativeSpeechBridge() }),
        },
      }),
  });

  // The browser tells us about connectivity; the platform decides what to do about it (§123).
  attachBrowserNetwork(platform.network as DefaultNetworkMonitor);

  if (encryption.cipher !== undefined) {
    // Rows written before the device had a key are sealed now, a bounded amount per launch. A
    // failure here costs nothing but a later retry: unsealed rows stay readable.
    try {
      const sealed = await withTimeout(
        () => sealExistingRows(platform.local, encryption.cipher as NonNullable<typeof encryption.cipher>),
        10_000, "seal existing rows");
      const total = sealed.memory + sealed.turns + sealed.cache + sealed.queue;
      if (total > 0) logger.info("sealed rows written before encryption", { ...sealed });
    } catch (e) {
      logger.warn("could not seal existing rows this launch", { error: String(e) });
    }
  }

  const selection = selectAgents(platform.agents, {
    enabled: config.enabledAgents, defaultAgent: config.defaultAgent,
  });

  // ADR-0015: a deployment that enables one agent installs that agent's knowledge only. A generated
  // application's agent carries a page per entity, so seeding the bundled agents beside it tripled
  // the first launch for knowledge nobody on this deployment can ask.
  onProgress?.("Installing agent knowledge…");
  const seeded = await seedDevice({
    local: platform.local,
    knowledge: platform.repositories.knowledge,
    embedder: platform.embedder,
    tenantId,
    agents: selection.agents,
    logger,
  });

  const agentIds: Record<string, string> = {};
  for (const { code, agentId } of seeded.agents) agentIds[code] = agentId;

  return {
    tenantId,
    platform,
    router: new AgentRouter(selection.agents),
    agents: selection.agents,
    defaultAgent: selection.defaultCode,
    agentIds,
    config,
    encryption: encryption.status,
    canSignOut: window.LapNativeBridge !== undefined || identity?.signOut !== undefined,
    signOutAndWipe: () => signOutAndWipe({
      auth: identity?.signOut === undefined ? nativeAuth() : { signOut: identity.signOut },
      keys: deviceKeys,
      indexedDb: typeof indexedDB === "undefined" ? undefined : indexedDB,
      closeDatabase: () => platform.dispose(),
      databaseName: "lap-agent",
    }),
  };
}

function nativeModelBridge(): NativeModelBridge | undefined {
  const native = window.LapNative;
  if (native === undefined) return undefined;
  return {
    id: "android-native",
    available: () => native.modelAvailable(),
    generate: (req) => native.modelGenerate(JSON.stringify(req)),
  };
}

function nativeSpeechBridge(): NativeSpeechBridge | undefined {
  const native = window.LapNative;
  if (native === undefined) return undefined;
  return {
    available: () => native.speechAvailable(),
    asrAvailable: () => native.asrAvailable?.() ?? native.speechAvailable(),
    ttsAvailable: () => native.ttsAvailable?.() ?? native.speechAvailable(),
    asrTranscribe: (pcm) => native.asrTranscribe(encodePcm(pcm)),
    ttsSynthesize: async (text) => {
      await native.ttsSpeak(text);
      return new Uint8Array();   // the host owns playback; no audio crosses the bridge
    },
    ttsCancel: () => native.ttsCancel(),
  };
}

function encodePcm(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
