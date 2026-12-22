import org.jetbrains.kotlin.gradle.dsl.JvmTarget

/**
 * Runs the Android shell's Kotlin **on the JVM**, under Robolectric.
 *
 * This is not an emulator and not a device. It is the real bytecode of `AgentBridge`,
 * `PlatformSpeechRecognizer`, `SpeechRuntime` and `CallerContext`, executing against Robolectric's
 * implementation of the Android framework — so the probes, the event payloads, the error mapping
 * and the hand-over semantics are *executed* rather than inspected.
 *
 * Why this exists: the APK cannot be built in this environment (the Android Gradle Plugin lives on
 * Google's Maven, which is blocked, and there is no KVM for an emulator). Robolectric's framework
 * jars come from Maven Central instead, so the logic can still be run. What stays unverified is
 * everything that is genuinely the device's: real recognition, real WebView JS evaluation, real
 * permission dialogs, resources, dex, and the 2 GB RAM budget.
 *
 * `MainActivity` is excluded on purpose — it is the one file that needs AndroidX, which is
 * unobtainable here. `scripts/check-kotlin.ts` type-checks it against documented stubs; nothing
 * runs it.
 */
plugins {
    kotlin("jvm") version "2.0.21"
}

/** Pinned to the same jar `scripts/check-kotlin.ts` type-checks against — one Android, one truth. */
val ANDROID_ALL = "org.robolectric:android-all:15-robolectric-13954326"

kotlin {
    compilerOptions { jvmTarget = JvmTarget.JVM_17 }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

sourceSets {
    main {
        // The shipped sources, compiled straight from where the APK takes them: there is no copy
        // to drift, and a test here fails against the code that actually ships.
        kotlin.srcDir("../app/src/main/java")
        kotlin.exclude("**/MainActivity.kt")
        // Stands in for the Gradle-generated class; kept in step with app/build.gradle.kts.
        java.srcDir("../typecheck")
        java.include("com/lap/agent/BuildConfig.java")
    }
}

dependencies {
    // The framework is `compileOnly` for the same reason `android.jar` is `provided` in a real
    // Android build: it is the platform, not a library to ship. Robolectric puts its own copy on
    // the test runtime classpath.
    compileOnly(ANDROID_ALL)
    testCompileOnly(ANDROID_ALL)
    // Also needed at test *runtime*: JUnit reads Robolectric's `@Config` annotation defaults —
    // which reference `android.app.Application` — before Robolectric's sandbox classloader exists.
    testRuntimeOnly(ANDROID_ALL)

    testImplementation("junit:junit:4.13.2")
    // androidx.test:monitor is published only on Google's Maven, which this environment cannot
    // reach. Robolectric pulls it transitively but only touches a handful of its interfaces, so it
    // is excluded here and supplied by the minimal declarations in `src/test/java/androidx`.
    testImplementation("org.robolectric:robolectric:4.14.1") {
        exclude(group = "androidx.test")
        exclude(group = "androidx.test.espresso")
    }
}

tasks.test {
    useJUnit()
    systemProperty("robolectric.logging", "stdout")
    testLogging {
        events("passed", "failed", "skipped")
        showStandardStreams = false
    }
}
