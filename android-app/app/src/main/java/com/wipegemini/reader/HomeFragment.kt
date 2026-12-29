package com.wipegemini.reader

import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.wipegemini.reader.databinding.FragmentHomeBinding
import kotlinx.coroutines.launch
import java.net.URLEncoder

class HomeFragment : Fragment() {

    private var _binding: FragmentHomeBinding? = null
    private val binding get() = _binding!!
    private lateinit var adapter: PlatformAdapter

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentHomeBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        adapter = PlatformAdapter(PlatformsData.ALL_PLATFORMS) { platform ->
            (activity as? MainActivity)?.openReader(platform.url)
        }
        binding.rvPlatforms.layoutManager = GridLayoutManager(requireContext(), 2)
        binding.rvPlatforms.adapter = adapter

        binding.btnGoUrl.setOnClickListener { submitUrlOrSearch() }
        binding.etUrlSearch.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                submitUrlOrSearch()
                true
            } else {
                false
            }
        }

        binding.etFilterPlatforms.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                val q = s?.toString()?.trim()?.lowercase().orEmpty()
                val filtered = if (q.isEmpty()) {
                    PlatformsData.ALL_PLATFORMS
                } else {
                    PlatformsData.ALL_PLATFORMS.filter { p ->
                        p.name.lowercase().contains(q) ||
                            p.category.lowercase().contains(q) ||
                            p.tags.any { it.lowercase().contains(q) }
                    }
                }
                adapter.submitList(filtered)
                binding.tvPlatformCount.text = "${filtered.size} web"
            }

            override fun afterTextChanged(s: Editable?) {}
        })

        val openAiHub = View.OnClickListener {
            (activity as? MainActivity)?.switchToAiHub()
        }
        binding.cardKeyStatus.setOnClickListener(openAiHub)
        binding.btnKeyCta.setOnClickListener(openAiHub)

        binding.cardWarpHelper.setOnClickListener { showWarpDnsDialog() }

        binding.tvHomeVersionPill.text = "v${BuildConfig.VERSION_NAME}"
        binding.tvHomeVersionPill.setOnClickListener { triggerManualUpdateCheck() }
        val openUpdateDialog = View.OnClickListener {
            val latest = GitHubUpdateManager.lastResult
            if (latest?.hasUpdate == true) {
                GitHubUpdateManager.showUpdateDialog(requireActivity(), latest)
            } else {
                triggerManualUpdateCheck()
            }
        }
        binding.cardUpdateAvailable.setOnClickListener(openUpdateDialog)
        binding.btnUpdateNowHome.setOnClickListener(openUpdateDialog)
    }

    override fun onResume() {
        super.onResume()
        refreshKeyBanner()
        refreshUpdateBanner(GitHubUpdateManager.lastResult)
    }

    fun refreshUpdateBanner(info: AppUpdateInfo?) {
        val b = _binding ?: return
        b.tvHomeVersionPill.text = "v${BuildConfig.VERSION_NAME}"
        if (info?.hasUpdate == true) {
            b.cardUpdateAvailable.visibility = View.VISIBLE
            b.tvUpdateBannerText.text = "🚀 Có bản mới ${info.latestTag} (hiện tại v${info.currentVersion})"
        } else {
            b.cardUpdateAvailable.visibility = View.GONE
        }
    }

    private fun triggerManualUpdateCheck() {
        val act = activity ?: return
        lifecycleScope.launch {
            val info = GitHubUpdateManager.checkForUpdates(act, force = true)
            (act as? MainActivity)?.refreshUpdateBadge(info)
            if (info.hasUpdate) {
                GitHubUpdateManager.showUpdateDialog(act, info)
            } else if (!info.error.isNullOrBlank()) {
                android.widget.Toast.makeText(act, info.error, android.widget.Toast.LENGTH_SHORT).show()
            } else {
                android.widget.Toast.makeText(
                    act,
                    "✓ Đang dùng phiên bản mới nhất (v${info.currentVersion})",
                    android.widget.Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun refreshKeyBanner() {
        val store = (requireActivity().application as WipeApp).dataStore
        val count = store.getApiKeyCount()
        val provider = store.getActiveProviderId().uppercase()
        if (count == 0) {
            binding.tvKeyStatusTitle.text = "Chưa có API Key (18 nền tảng AI)"
            binding.tvKeyStatusSub.text = "Bấm chọn Gemini / Groq / OpenRouter miễn phí để dịch siêu tốc."
            binding.btnKeyCta.text = getString(R.string.add_key_cta)
            binding.btnKeyCta.setTextColor(ContextCompat.getColor(requireContext(), R.color.accent_yellow))
        } else {
            binding.tvKeyStatusTitle.text = "⚡ AI chính: $provider · $count Key sẵn sàng"
            binding.tvKeyStatusSub.text = "Xoay vòng 0ms đa Key × Model & tự đổi hãng khi cạn hạn mức."
            binding.btnKeyCta.text = "Nền tảng AI"
            binding.btnKeyCta.setTextColor(ContextCompat.getColor(requireContext(), R.color.accent_emerald))
        }
    }

    private fun submitUrlOrSearch() {
        val raw = binding.etUrlSearch.text?.toString()?.trim().orEmpty()
        if (raw.isEmpty()) return
        val url = when {
            raw.startsWith("http://", true) || raw.startsWith("https://", true) -> raw
            raw.contains(".") && !raw.contains(" ") -> "https://$raw"
            else -> "https://www.google.com/search?q=${URLEncoder.encode(raw, "UTF-8")}"
        }
        (activity as? MainActivity)?.openReader(url)
    }

    private fun showWarpDnsDialog() {
        MaterialAlertDialogBuilder(requireContext())
            .setTitle("Vượt chặn MangaDex / Bato")
            .setMessage(
                "Nếu nhà mạng chặn trang truyện, hãy bật Private DNS (`one.one.one.one`) trong cài đặt Android hoặc dùng app 1.1.1.1 WARP miễn phí."
            )
            .setPositiveButton("Mở Cài đặt Mạng / DNS") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
            .setNeutralButton("Tải 1.1.1.1 WARP") { _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://one.one.one.one/")))
                } catch (_: Exception) {
                }
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    private class PlatformAdapter(
        private var items: List<ComicPlatform>,
        private val onClick: (ComicPlatform) -> Unit
    ) : RecyclerView.Adapter<PlatformAdapter.VH>() {

        fun submitList(newItems: List<ComicPlatform>) {
            items = newItems
            notifyDataSetChanged()
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_platform, parent, false)
            return VH(v)
        }

        override fun onBindViewHolder(holder: VH, position: Int) {
            holder.bind(items[position], onClick)
        }

        override fun getItemCount(): Int = items.size

        class VH(itemView: View) : RecyclerView.ViewHolder(itemView) {
            private val badge: TextView = itemView.findViewById(R.id.tv_badge_letter)
            private val type: TextView = itemView.findViewById(R.id.tv_platform_type)
            private val name: TextView = itemView.findViewById(R.id.tv_platform_name)
            private val tagsRow: LinearLayout = itemView.findViewById(R.id.tags_row)

            fun bind(p: ComicPlatform, onClick: (ComicPlatform) -> Unit) {
                name.text = p.name
                type.text = p.category
                badge.text = p.badge
                val accent = try {
                    Color.parseColor(p.accentHex)
                } catch (_: Exception) {
                    Color.parseColor("#10B981")
                }
                badge.background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.argb(46, Color.red(accent), Color.green(accent), Color.blue(accent)))
                    setStroke(2, Color.argb(140, Color.red(accent), Color.green(accent), Color.blue(accent)))
                }
                badge.setTextColor(accent)

                tagsRow.removeAllViews()
                val ctx = itemView.context
                val density = ctx.resources.displayMetrics.density
                for (tag in p.tags.take(3)) {
                    val tv = TextView(ctx).apply {
                        text = tag
                        textSize = 10.5f
                        setTextColor(
                            if (tag == "WARP") ContextCompat.getColor(ctx, R.color.accent_yellow)
                            else ContextCompat.getColor(ctx, R.color.accent_emerald)
                        )
                        setBackgroundResource(R.drawable.bg_chip_tag)
                        val padH = (7 * density).toInt()
                        val padV = (2 * density).toInt()
                        setPadding(padH, padV, padH, padV)
                        val lp = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.WRAP_CONTENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        )
                        lp.marginEnd = (5 * density).toInt()
                        layoutParams = lp
                    }
                    tagsRow.addView(tv)
                }
                itemView.setOnClickListener { onClick(p) }
            }
        }
    }
}
