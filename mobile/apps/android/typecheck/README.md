# Type-check stubs

These files exist so `scripts/check-kotlin.ts` can **type-check** the shell, not merely parse it.
They are never compiled into the APK: Gradle's source set is `app/src/main/java`, and this tree
sits outside it.

## Why they exist

The gate resolves `android.*` against the real Android 15 framework
(`org.robolectric:android-all`, mirrored on Maven Central). AndroidX is a different story — it is
published only on Google's Maven, which this build environment cannot reach, and it is not
mirrored to Maven Central. So the handful of AndroidX symbols `MainActivity` uses are declared
here instead.

## What that is worth, and what it is not

Everything under `androidx/` is **transcribed from the official reference documentation**, not
taken from the library. Compiling against it proves that our *call shapes* match the documented
signatures — the argument types, the arity, the return types, the static-ness. It cannot prove
anything about the library itself, and a stub that is wrong in the same way the calling code is
wrong will agree with itself happily.

Treat this tier as **documentation-verified**, and treat everything that resolves against
`android-all` as **compiler-verified**. `ADR/0001-spike-results.md` keeps that distinction, and it
matters: the two claims are not the same strength.

Sources, checked against `androidx.webkit:webkit:1.12.1` and the versions pinned in
`app/build.gradle.kts`:

| Stub | Reference |
|---|---|
| `WebViewCompat.addDocumentStartJavaScript` | developer.android.com/reference/androidx/webkit/WebViewCompat (added in 1.9.0) |
| `WebViewFeature.DOCUMENT_START_SCRIPT`, `isFeatureSupported` | developer.android.com/reference/androidx/webkit/WebViewFeature |
| `WebViewAssetLoader`, `Builder`, `AssetsPathHandler` | developer.android.com/reference/androidx/webkit/WebViewAssetLoader |
| `WebViewClientCompat` | developer.android.com/reference/androidx/webkit/WebViewClientCompat |
| `ComponentActivity`, `registerForActivityResult` | developer.android.com/reference/androidx/activity/ComponentActivity |
| `ActivityResultContracts.RequestMultiplePermissions` | developer.android.com/reference/androidx/activity/result/contract/ActivityResultContracts.RequestMultiplePermissions |
| `ContextCompat.checkSelfPermission` | developer.android.com/reference/androidx/core/content/ContextCompat |

`com/lap/agent/BuildConfig.java` stands in for the class Gradle generates from
`buildConfigField` declarations in `app/build.gradle.kts`; keep the two in step.

When a real Android SDK is available, delete this directory and point the gate at the SDK — the
stubs are a consequence of the sandbox, not a design choice.
