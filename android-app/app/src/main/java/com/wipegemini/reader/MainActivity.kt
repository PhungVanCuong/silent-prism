package com.wipegemini.reader

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.fragment.app.Fragment
import com.wipegemini.reader.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private var lastBackPressMs = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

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
                R.id.nav_settings -> showTab(SettingsFragment(), "settings")
                else -> false
            }
        }

        if (savedInstanceState == null) {
            val startTab = intent?.getStringExtra(EXTRA_START_TAB)
            if (startTab == "settings") {
                binding.bottomNav.selectedItemId = R.id.nav_settings
            } else {
                binding.bottomNav.selectedItemId = R.id.nav_home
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
        if (intent.getStringExtra(EXTRA_START_TAB) == "settings") {
            binding.bottomNav.selectedItemId = R.id.nav_settings
        }
    }

    fun switchToSettings() {
        binding.bottomNav.selectedItemId = R.id.nav_settings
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
