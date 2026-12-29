package com.wipegemini.reader

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.wipegemini.reader.databinding.ActivityMainBinding
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private var lastBackPressMs = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        val store = (application as WipeApp).dataStore
        applyDelegateNightMode(store.getThemeMode())
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        applyThemeSurface(store.getThemeMode())

        ViewCompat.setOnApplyWindowInsetsListener(binding.rootMain) { _, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            binding.fragmentContainer.updatePadding(top = sysBars.top)
            binding.bottomNav.updatePadding(bottom = sysBars.bottom)
            insets
        }

        binding.bottomNav.setOnItemSelectedListener { item ->
            when (item.itemId) {
                R.id.nav_home -> showTab(HomeFragment(), "home")
                R.id.nav_library -> showTab(LibraryFragment(), "library")
                R.id.nav_ai_hub -> showTab(AiHubFragment.newInstance(), "ai_hub")
                R.id.nav_settings -> showTab(SettingsFragment(), "settings")
                else -> false
            }
        }

        if (savedInstanceState == null) {
            selectStartTab(intent?.getStringExtra(EXTRA_START_TAB))
        }

        // Background GitHub SemVer Auto-Updater (throttled to 6h, never blocks startup!)
        lifecycleScope.launch {
            val info = GitHubUpdateManager.checkForUpdates(this@MainActivity, force = false)
            refreshUpdateBadge(info)
            if (info.hasUpdate && !GitHubUpdateManager.isVersionSkipped(this@MainActivity, info.latestVersion)) {
                GitHubUpdateManager.showUpdateDialog(this@MainActivity, info)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.bottomNav.selectedItemId != R.id.nav_home) {
                    binding.bottomNav.selectedItemId = R.id.nav_home
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressMs < 2000L) {
                    finish()
                } else {
                    lastBackPressMs = now
                    Toast.makeText(this@MainActivity, R.string.back_exit_hint, Toast.LENGTH_SHORT).show()
                }
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        selectStartTab(intent.getStringExtra(EXTRA_START_TAB))
    }

    private fun selectStartTab(startTab: String?) {
        binding.bottomNav.selectedItemId = when (startTab) {
            "ai_hub" -> R.id.nav_ai_hub
            "settings" -> R.id.nav_settings
            "library" -> R.id.nav_library
            else -> R.id.nav_home
        }
    }

    fun switchToAiHub() {
        binding.bottomNav.selectedItemId = R.id.nav_ai_hub
    }

    fun switchToSettings() {
        binding.bottomNav.selectedItemId = R.id.nav_settings
    }

    fun refreshUpdateBadge(info: AppUpdateInfo?) {
        if (info?.hasUpdate == true) {
            val badge = binding.bottomNav.getOrCreateBadge(R.id.nav_settings)
            badge.isVisible = true
            badge.backgroundColor = ContextCompat.getColor(this, R.color.accent_danger)
        } else {
            binding.bottomNav.removeBadge(R.id.nav_settings)
        }
        val homeFrag = supportFragmentManager.findFragmentByTag("home") as? HomeFragment
        homeFrag?.refreshUpdateBanner(info)
    }

    fun applyThemeMode(mode: String) {
        applyDelegateNightMode(mode)
        applyThemeSurface(mode)
    }

    private fun applyDelegateNightMode(mode: String) {
        AppCompatDelegate.setDefaultNightMode(
            if (mode == "light") AppCompatDelegate.MODE_NIGHT_NO else AppCompatDelegate.MODE_NIGHT_YES
        )
    }

    private fun applyThemeSurface(mode: String) {
        val isLight = mode == "light"
        val bgColor = when (mode) {
            "amoled" -> ContextCompat.getColor(this, R.color.bg_amoled)
            "light" -> ContextCompat.getColor(this, R.color.bg_light)
            else -> ContextCompat.getColor(this, R.color.bg_obsidian)
        }
        val navColor = when (mode) {
            "amoled" -> ContextCompat.getColor(this, R.color.bg_amoled)
            "light" -> ContextCompat.getColor(this, R.color.nav_bar_light)
            else -> ContextCompat.getColor(this, R.color.nav_bar_glass)
        }
        binding.rootMain.setBackgroundColor(bgColor)
        binding.bottomNav.setBackgroundColor(navColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = navColor
        val insetsCtrl = WindowCompat.getInsetsController(window, window.decorView)
        insetsCtrl.isAppearanceLightStatusBars = isLight
        insetsCtrl.isAppearanceLightNavigationBars = isLight
    }

    fun openReader(url: String) {
        val intent = Intent(this, ReaderActivity::class.java).apply {
            putExtra(ReaderActivity.EXTRA_URL, url)
        }
        startActivity(intent)
    }

    private fun showTab(fragment: Fragment, tag: String): Boolean {
        val fm = supportFragmentManager
        val existing = fm.findFragmentByTag(tag)
        val tx = fm.beginTransaction()
        for (f in fm.fragments) {
            tx.hide(f)
        }
        if (existing != null) {
            tx.show(existing)
        } else {
            tx.add(R.id.fragment_container, fragment, tag)
        }
        tx.commitAllowingStateLoss()
        return true
    }

    companion object {
        const val EXTRA_START_TAB = "start_tab"
    }
}
