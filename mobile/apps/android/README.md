# Android shell

The Kotlin shell that hosts the device app (Part II §58–60).

## What is native and what is not

Kotlin owns the things the JS side cannot reach: lifecycle, permissions, audio routing, telecom,
and the native model/speech runtimes. It owns **no agent logic**. The Agent Runtime, PGlite,
context assembly, memory, RAG and Electric sync all run inside the WebView payload — the same
bundle that `pnpm test:e2e` exercises in a real browser. That is deliberate: the code path proved
by the end-to-end suite is the code path that ships.

```
MainActivity (WebView + WebViewAssetLoader)
  └── assets/www/  ......... the built device app (apps/web/dist)
  └── AgentBridge  ......... @JavascriptInterface surface
        ├── NativeModelRuntime ........ llama.cpp / onnxruntime via JNI  (liblapllm)
        ├── SpeechRuntime ............. Sherpa-ONNX-class ASR via JNI    (liblapasr)
        ├── PlatformSpeechRecognizer .. android.speech, streaming, on-device preferred
        └── TextToSpeech .............. platform TTS, playback stays native
AgentCallScreeningService .... identifies an incoming caller (Part II §137)
```

## Building

The APK embeds the web bundle, so build that first:

```bash
pnpm install
pnpm --filter @lap/web build          # produces apps/web/dist
cd apps/android
LAP_AGENT_CONFIG='{"AGENT_API_URL":"https://agent-api.internal", ...}' \
  ./gradlew assembleRelease
```

`preBuild` depends on `syncWebBundle`, which copies `apps/web/dist` into
`app/src/main/assets/www`, so the APK cannot ship a stale bundle.

**Prerequisites:** Android SDK 35, JDK 17, and the Android Gradle Plugin's usual toolchain. The
Gradle wrapper jar is intentionally not committed; run `gradle wrapper` once (Gradle 8.9+) to
generate it, or build with a local `gradle`.

> This module has **not** been assembled or run in this environment — no Android SDK, no
> emulator (the container has no `/dev/kvm` and the CPU exposes no virtualization flags), and the
> Android Gradle Plugin is published only on Google's Maven, which the network policy blocks.
>
> Its Kotlin *is* type-checked on every CI run against the real Android 15 framework, and
> `AgentBridge`, `PlatformSpeechRecognizer` and `CallerContext` are **executed** under Robolectric
> (`jvm-test/`, 13 tests, run by `pnpm test:android`) — so the probes, the JSON that reaches the
> WebView, the error translation and the caller hand-over are behavior that has run, not code that
> has been read. The rest of this note still stands:
> (`scripts/check-kotlin.ts`, using Robolectric's `android-all` from Maven Central), so a wrong
> argument type, a missing override or a renamed constant fails the build. AndroidX resolves
> against documented stubs (`typecheck/`), which is a weaker claim — see that directory's README.
> Resources, manifest merging, lint and dex still need the SDK.
>
> Everything it hosts *has* been exercised: the web bundle it loads passes the browser end-to-end
> suite — including the Android recognition path, driven through a stubbed bridge — and the
> platform beneath it passes 50 integration tests against real PGlite and real PostgreSQL.
> Treat the first `assembleDebug` as the remaining verification step, together with the on-device
> spike in Appendix F.

## Configuration

`LAP_AGENT_CONFIG` is compiled into `BuildConfig.AGENT_CONFIG_JSON` and injected as
`window.__LAP_ENV__` before the bundle loads — as a **document-start script**
(`WebViewCompat.addDocumentStartJavaScript`), with an `onPageStarted` fallback for WebViews that
lack the feature. Injecting it any earlier does not work: `evaluateJavascript` before `loadUrl`
runs against the WebView's empty starting document, and the navigation discards it. The bundle
then falls back to `loadConfig`'s localhost defaults and the device reaches nothing while looking
perfectly healthy. It carries **endpoints only** — credentials belong
to the server layer (I-12). The app refuses cleartext traffic outside debug builds.

## Voice

**A WebView has no Web Speech API.** `webkitSpeechRecognition` is a Chrome feature; it does not
exist in the WebView this shell hosts. The browser path in `apps/web/src/platform/voice.ts` is
therefore not a fallback here — it is nothing at all, and an app that relies on it tells a phone
user their device cannot listen.

`PlatformSpeechRecognizer` is the path that runs on the device: `android.speech.SpeechRecognizer`,
on-device recognition where the platform offers it (API 33+) and `EXTRA_PREFER_OFFLINE` below
that, so voice survives a device with no coverage (I-13). Partial hypotheses stream to the UI
while the user is still speaking; only the final transcript becomes a turn (Part II §56). Audio
never crosses the bridge — the engine owns the microphone, and only text travels to JS (§55).

Error codes are translated into the Web Speech vocabulary (`not-allowed`, `no-speech`, …) so the
JS layer has one set of codes to map, whichever engine produced them.

## Native runtimes

`NativeModelRuntime` and `SpeechRuntime` load `liblapllm` / `liblapasr` lazily and report
`available() == false` when they are missing. That is a supported state, not an error: the
platform then uses its deterministic fallback (ADR-0002) so a device with no weights resident
still answers from local memory, local RAG and cached business data (I-13).

Model files are expected at `filesDir/models/qwen3-0.6b-q4_k_m.gguf`. Ship them via your MDM or
first-run download; do not bake multi-hundred-megabyte weights into the APK.

## Storage

The WebView loads from `https://appassets.androidplatform.net`, which gives it a real origin so
IndexedDB — and therefore PGlite persistence — works. A `file://` origin has no durable storage
and the device database would be lost on every launch.
