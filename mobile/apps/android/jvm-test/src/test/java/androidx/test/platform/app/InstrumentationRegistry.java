package androidx.test.platform.app;

import android.app.Instrumentation;
import android.os.Bundle;

/**
 * Minimal stand-in for the AndroidX Test class of the same name.
 *
 * Robolectric registers its instrumentation here during environment setup. The real artifact
 * (`androidx.test:monitor`) is published only on Google's Maven, which this environment cannot
 * reach, so it is excluded from the dependency graph and this declaration takes its place.
 *
 * This is test-harness scaffolding: nothing in `apps/android/app` refers to it, and it is not on
 * the APK's classpath. It exists so Robolectric can boot.
 */
public final class InstrumentationRegistry {

    private static volatile Instrumentation instrumentation;
    private static volatile Bundle arguments = new Bundle();

    private InstrumentationRegistry() { }

    public static Instrumentation getInstrumentation() {
        Instrumentation current = instrumentation;
        if (current == null) {
            throw new IllegalStateException("No instrumentation registered.");
        }
        return current;
    }

    public static void registerInstance(Instrumentation newInstrumentation, Bundle newArguments) {
        instrumentation = newInstrumentation;
        arguments = newArguments;
    }

    public static Bundle getArguments() {
        return arguments;
    }
}
