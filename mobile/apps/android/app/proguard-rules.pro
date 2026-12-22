# The WebView calls these by name across the JS bridge; obfuscating them breaks the app silently.
-keepclassmembers class com.lap.agent.AgentBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.lap.agent.NativeModelRuntime { native <methods>; }
-keep class com.lap.agent.SpeechRuntime { native <methods>; }
