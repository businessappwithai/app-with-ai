import {
  AppError,
  type GenerationRequest, type LanguageModel, type ModelDelta, type ModelProposal,
  type ModelResponse, type NativeModelBridge, type StructuredGenerationRequest,
} from "@lap/agent-domain";
import { type AppConfig, withTimeout } from "@lap/shared-kernel";
import { parseProposal } from "./proposal.js";
import { renderProposalPrompt, renderSystemPrompt } from "./prompt.js";

/** Config subset every adapter needs; keeps adapters constructible in tests (§0.7). */
export type ModelConfig = Pick<
  AppConfig, "llmModel" | "llmTemperature" | "llmMaxOutputTokens" | "llmTimeoutMs"
>;

/**
 * Shared plumbing: prompt rendering, timeout, structured decoding. Concrete runtimes only
 * implement `complete` (I-9: every path here is bounded and returns typed errors).
 */
export abstract class BaseLanguageModel implements LanguageModel {
  abstract readonly id: string;

  constructor(protected readonly cfg: ModelConfig) {}

  protected abstract complete(req: GenerationRequest): Promise<string>;

  async generate(req: GenerationRequest): Promise<ModelResponse> {
    const text = await withTimeout(
      () => this.complete(req),
      this.cfg.llmTimeoutMs,
      `model.generate:${this.id}`,
    );
    return {
      text,
      tokensIn: Math.ceil(req.prompt.length / 4),
      tokensOut: Math.ceil(text.length / 4),
      model: this.cfg.llmModel,
      finishReason: "stop",
    };
  }

  /** Default streaming: chunk a completed generation. Runtimes with native token streaming
   *  override this (Part II §55: voice needs first-token latency, not whole responses). */
  async *generateStream(req: GenerationRequest): AsyncIterable<ModelDelta> {
    const res = await this.generate(req);
    for (const word of res.text.split(/(\s+)/)) {
      if (word !== "") yield { text: word, done: false };
    }
    yield { text: "", done: true };
  }

  async generateStructured<T = ModelProposal>(req: StructuredGenerationRequest): Promise<T> {
    const raw = await withTimeout(
      () => this.complete({
        prompt: renderProposalPrompt(req),
        system: renderSystemPrompt(req),
        maxOutputTokens: this.cfg.llmMaxOutputTokens,
        temperature: req.temperature ?? this.cfg.llmTemperature,
        ...(req.traceId === undefined ? {} : { traceId: req.traceId }),
      }),
      this.cfg.llmTimeoutMs,
      `model.generateStructured:${this.id}`,
    );
    return parseProposal(raw) as T;
  }
}

/**
 * Local runtimes (llama.cpp / onnxruntime) execute on the native side of the Android app
 * (Part II §59). The bridge is a port so the JS half stays unit-testable (§0.8).
 */
export class NativeBridgeModel extends BaseLanguageModel {
  constructor(
    readonly id: string,
    cfg: ModelConfig,
    private readonly bridge: NativeModelBridge,
  ) {
    super(cfg);
  }

  protected async complete(req: GenerationRequest): Promise<string> {
    if (!this.bridge.available()) {
      throw AppError.of("unavailable", `${this.id} bridge not available on this device`, {
        invariant: "I-9",
      });
    }
    return this.bridge.generate({
      prompt: req.prompt,
      ...(req.system === undefined ? {} : { system: req.system }),
      maxTokens: req.maxOutputTokens ?? this.cfg.llmMaxOutputTokens,
      temperature: req.temperature ?? this.cfg.llmTemperature,
      ...(req.stop === undefined ? {} : { stop: req.stop }),
    });
  }
}

export class LlamaCppModel extends NativeBridgeModel {
  constructor(cfg: ModelConfig, bridge: NativeModelBridge) {
    super("llama.cpp", cfg, bridge);
  }
}

export class OnnxModel extends NativeBridgeModel {
  constructor(cfg: ModelConfig, bridge: NativeModelBridge) {
    super("onnx", cfg, bridge);
  }
}

export interface RemoteModelOptions {
  baseUrl: string;
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch;
}

interface RemoteCompletion {
  text?: string;
  choices?: { message?: { content?: string }; text?: string }[];
}

/** Server-side generation. I-12: the key is supplied by the host, never by an agent package. */
export class RemoteModel extends BaseLanguageModel {
  readonly id = "remote";
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: ModelConfig, private readonly options: RemoteModelOptions) {
    super(cfg);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  protected async complete(req: GenerationRequest): Promise<string> {
    const res = await this.fetchImpl(new URL("/v1/generate", this.options.baseUrl).toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.options.apiKey === undefined ? {} : { authorization: `Bearer ${this.options.apiKey}` }),
      },
      body: JSON.stringify({
        model: this.cfg.llmModel,
        system: req.system,
        prompt: req.prompt,
        temperature: req.temperature ?? this.cfg.llmTemperature,
        max_tokens: req.maxOutputTokens ?? this.cfg.llmMaxOutputTokens,
        stop: req.stop,
      }),
    });

    if (!res.ok) {
      throw AppError.of("unavailable", `remote model failed: ${res.status}`, { invariant: "I-9" });
    }
    const body = (await res.json()) as RemoteCompletion;
    const text = body.text
      ?? body.choices?.[0]?.message?.content
      ?? body.choices?.[0]?.text;
    if (typeof text !== "string") {
      throw AppError.of("unavailable", "remote model returned no text", { invariant: "I-9" });
    }
    return text;
  }
}

/**
 * I-9: "defined fallback" made concrete. The primary runtime is tried first; on timeout or
 * unavailability the secondary answers, so losing the model does not lose the turn (I-13).
 */
export class FallbackModel implements LanguageModel {
  readonly id: string;

  constructor(
    private readonly primary: LanguageModel,
    private readonly secondary: LanguageModel,
    private readonly onFallback?: (e: AppError) => void,
  ) {
    this.id = `${primary.id}->${secondary.id}`;
  }

  private shouldFallback(e: AppError): boolean {
    return e.kind === "timeout" || e.kind === "unavailable" || e.kind === "validation";
  }

  async generate(req: GenerationRequest): Promise<ModelResponse> {
    try {
      return await this.primary.generate(req);
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      if (!this.shouldFallback(error)) throw error;
      this.onFallback?.(error);
      return this.secondary.generate(req);
    }
  }

  async *generateStream(req: GenerationRequest): AsyncIterable<ModelDelta> {
    try {
      // Materializing the first delta proves the primary is alive before committing the stream.
      const iterator = this.primary.generateStream(req)[Symbol.asyncIterator]();
      const first = await iterator.next();
      if (first.done !== true) yield first.value;
      let next = await iterator.next();
      while (next.done !== true) {
        yield next.value;
        next = await iterator.next();
      }
      return;
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      if (!this.shouldFallback(error)) throw error;
      this.onFallback?.(error);
    }
    yield* this.secondary.generateStream(req);
  }

  async generateStructured<T = ModelProposal>(req: StructuredGenerationRequest): Promise<T> {
    try {
      return await this.primary.generateStructured<T>(req);
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      if (!this.shouldFallback(error)) throw error;
      this.onFallback?.(error);
      return this.secondary.generateStructured<T>(req);
    }
  }
}
