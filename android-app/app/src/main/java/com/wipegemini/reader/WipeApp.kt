package com.wipegemini.reader

import android.app.Application
import android.webkit.WebView

class WipeApp : Application() {

    lateinit var dataStore: DataStoreManager
        private set

    lateinit var adBlockEngine: AdBlockEngine
        private set

    lateinit var runtimeHost: ExtensionRuntimeHost
        private set

    override fun onCreate() {
        super.onCreate()
        dataStore = DataStoreManager(this)
        adBlockEngine = AdBlockEngine(this, dataStore)
        runtimeHost = ExtensionRuntimeHost(this, dataStore)
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        runtimeHost.ensureStarted()
    }
}
