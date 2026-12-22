package androidx.test.runner.intent;

public final class IntentStubberRegistry {

    private static volatile IntentStubber instance;

    private IntentStubberRegistry() { }

    public static IntentStubber getInstance() {
        IntentStubber current = instance;
        if (current == null) {
            throw new IllegalStateException("No intent stubber registered.");
        }
        return current;
    }

    public static void load(IntentStubber stubber) {
        instance = stubber;
    }

    public static boolean isLoaded() {
        return instance != null;
    }

    public static void reset() {
        instance = null;
    }
}
