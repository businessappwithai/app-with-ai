package androidx.test.internal.runner.lifecycle;

import android.app.Activity;
import androidx.test.runner.lifecycle.ActivityLifecycleCallback;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitor;
import androidx.test.runner.lifecycle.Stage;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/** See androidx/test/platform/app/InstrumentationRegistry.java for why this stands in. */
public final class ActivityLifecycleMonitorImpl implements ActivityLifecycleMonitor {

    private final List<ActivityLifecycleCallback> callbacks = new CopyOnWriteArrayList<>();
    private final Map<Activity, Stage> stages = new WeakHashMap<>();

    public ActivityLifecycleMonitorImpl() { }

    public ActivityLifecycleMonitorImpl(boolean declawThreadCheck) { }

    @Override public void addLifecycleCallback(ActivityLifecycleCallback callback) {
        callbacks.add(callback);
    }

    @Override public void removeLifecycleCallback(ActivityLifecycleCallback callback) {
        callbacks.remove(callback);
    }

    @Override public synchronized Collection<Activity> getActivitiesInStage(Stage stage) {
        List<Activity> found = new ArrayList<>();
        for (Map.Entry<Activity, Stage> entry : stages.entrySet()) {
            if (entry.getValue() == stage) found.add(entry.getKey());
        }
        return found;
    }

    @Override public synchronized Stage getLifecycleStageOf(Activity activity) {
        Stage stage = stages.get(activity);
        return stage == null ? Stage.PRE_ON_CREATE : stage;
    }

    public void signalLifecycleChange(Stage stage, Activity activity) {
        record(activity, stage);
    }

    public void signalLifecycleChange(Activity activity, Stage stage) {
        record(activity, stage);
    }

    private void record(Activity activity, Stage stage) {
        synchronized (this) { stages.put(activity, stage); }
        for (ActivityLifecycleCallback callback : callbacks) {
            callback.onActivityLifecycleChanged(activity, stage);
        }
    }
}
