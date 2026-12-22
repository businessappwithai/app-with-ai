package androidx.webkit;

import android.webkit.WebView;
import java.util.Set;

public class WebViewCompat {
    /**
     * @UiThread @RequiresFeature(name = WebViewFeature.DOCUMENT_START_SCRIPT)
     * public static ScriptHandler addDocumentStartJavaScript(WebView, String, Set<String>)
     */
    public static ScriptHandler addDocumentStartJavaScript(
            WebView webview, String script, Set<String> allowedOriginRules) {
        throw new RuntimeException("stub");
    }
}
