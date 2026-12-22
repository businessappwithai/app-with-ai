package androidx.test.runner.lifecycle;

/** See the note in InstrumentationRegistry: AndroidX Test is unreachable, so this stands in. */
public enum Stage {
    PRE_ON_CREATE, CREATED, STARTED, RESUMED, PAUSED, STOPPED, RESTARTED, DESTROYED
}
