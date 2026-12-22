package com.lap.agent

import android.app.Application
import android.webkit.WebView

class AgentApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Debuggable WebView contents in debug builds only: the device database holds tenant data.
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
    }
}
