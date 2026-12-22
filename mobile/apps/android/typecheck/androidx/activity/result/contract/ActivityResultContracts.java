package androidx.activity.result.contract;

import java.util.Map;

public final class ActivityResultContracts {
    /** Input: String[] of permissions. Output: Map<String, Boolean> of decisions. */
    public static final class RequestMultiplePermissions
            extends ActivityResultContract<String[], Map<String, Boolean>> {
        public RequestMultiplePermissions() { }
    }
}
