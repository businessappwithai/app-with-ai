package androidx.webkit;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;

public final class WebViewAssetLoader {

    public interface PathHandler {
        WebResourceResponse handle(String path);
    }

    public static final class AssetsPathHandler implements PathHandler {
        public AssetsPathHandler(Context context) { }
        @Override public WebResourceResponse handle(String path) { throw new RuntimeException("stub"); }
    }

    public static final class Builder {
        public Builder setDomain(String domain) { throw new RuntimeException("stub"); }
        public Builder addPathHandler(String path, PathHandler handler) { throw new RuntimeException("stub"); }
        public WebViewAssetLoader build() { throw new RuntimeException("stub"); }
    }

    public WebResourceResponse shouldInterceptRequest(Uri url) { throw new RuntimeException("stub"); }
}
