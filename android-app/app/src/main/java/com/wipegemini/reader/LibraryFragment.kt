package com.wipegemini.reader

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageButton
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.tabs.TabLayout
import com.wipegemini.reader.databinding.FragmentLibraryBinding
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

class LibraryFragment : Fragment() {

    private var _binding: FragmentLibraryBinding? = null
    private val binding get() = _binding!!
    private lateinit var adapter: LibraryAdapter
    private var showingHistory = false
    private var sortAz = false
    private var searchQuery = ""

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentLibraryBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        adapter = LibraryAdapter(
            onOpen = { entry -> (activity as? MainActivity)?.openReader(entry.url) },
            onLongPress = { entry ->
                if (!showingHistory) showBookmarkActionMenu(entry)
            },
            onDelete = { entry ->
                val store = (requireActivity().application as WipeApp).dataStore
                if (showingHistory) store.removeHistory(entry.url) else store.removeBookmark(entry.url)
                reloadList()
            }
        )
        binding.rvLibrary.layoutManager = LinearLayoutManager(requireContext())
        binding.rvLibrary.adapter = adapter

        binding.etLibrarySearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                searchQuery = s?.toString()?.trim()?.lowercase().orEmpty()
                reloadList()
            }

            override fun afterTextChanged(s: Editable?) {}
        })

        binding.tabLibrary.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab?) {
                showingHistory = (tab?.position ?: 0) == 1
                binding.btnSortLibrary.visibility = if (showingHistory) View.GONE else View.VISIBLE
                reloadList()
            }

            override fun onTabUnselected(tab: TabLayout.Tab?) {}
            override fun onTabReselected(tab: TabLayout.Tab?) {}
        })

        binding.btnSortLibrary.setOnClickListener {
            sortAz = !sortAz
            binding.btnSortLibrary.text = if (sortAz) "Tên A–Z" else "Mới nhất"
            reloadList()
        }

        binding.btnClearLibrary.setOnClickListener {
            val store = (requireActivity().application as WipeApp).dataStore
            if (showingHistory) store.clearHistory() else store.clearBookmarks()
            reloadList()
        }
    }

    override fun onResume() {
        super.onResume()
        reloadList()
    }

    override fun onHiddenChanged(hidden: Boolean) {
        super.onHiddenChanged(hidden)
        if (!hidden && _binding != null) reloadList()
    }

    private fun showBookmarkActionMenu(entry: LibraryEntry) {
        val store = (requireActivity().application as WipeApp).dataStore
        val actions = arrayOf(
            if (entry.pinned) "Bỏ ghim khỏi đầu danh sách" else "📌 Ghim lên đầu Tủ sách",
            "🏷 Đánh dấu: Đang đọc",
            "⭐ Đánh dấu: Yêu thích",
            "🕒 Đánh dấu: Đọc sau",
            "✅ Đánh dấu: Đã xong",
            "🗑 Xóa khỏi Tủ sách"
        )
        MaterialAlertDialogBuilder(requireContext())
            .setTitle(entry.title)
            .setItems(actions) { _, which ->
                when (which) {
                    0 -> store.updateBookmarkMeta(entry.url, pinned = !entry.pinned)
                    1 -> store.updateBookmarkMeta(entry.url, tag = "reading")
                    2 -> store.updateBookmarkMeta(entry.url, tag = "favorite")
                    3 -> store.updateBookmarkMeta(entry.url, tag = "plan")
                    4 -> store.updateBookmarkMeta(entry.url, tag = "completed")
                    5 -> store.removeBookmark(entry.url)
                }
                reloadList()
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun bucketLabelFor(ts: Long): String {
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val startToday = cal.timeInMillis
        val startYesterday = startToday - 86_400_000L
        val startWeek = startToday - 7 * 86_400_000L
        return when {
            ts >= startToday -> "Hôm nay"
            ts >= startYesterday -> "Hôm qua"
            ts >= startWeek -> "7 ngày qua"
            else -> "Cũ hơn"
        }
    }

    private fun tagLabelFor(tag: String): String = when (tag) {
        "favorite" -> "Yêu thích"
        "plan" -> "Đọc sau"
        "completed" -> "Đã xong"
        else -> "Đang đọc"
    }

    private fun reloadList() {
        val store = (requireActivity().application as WipeApp).dataStore
        val raw = if (showingHistory) store.getHistory() else store.getBookmarks()
        val filtered = raw.filter { e ->
            searchQuery.isEmpty() ||
                e.title.lowercase().contains(searchQuery) ||
                e.domain.lowercase().contains(searchQuery) ||
                e.url.lowercase().contains(searchQuery)
        }

        val sorted = if (showingHistory) {
            filtered.sortedByDescending { it.timestamp }
        } else if (sortAz) {
            filtered.sortedWith(compareByDescending<LibraryEntry> { it.pinned }.thenBy { it.title.lowercase() })
        } else {
            filtered.sortedWith(compareByDescending<LibraryEntry> { it.pinned }.thenByDescending { it.timestamp })
        }

        val displayRows = sorted.map { e ->
            val prefix = if (showingHistory) "[${bucketLabelFor(e.timestamp)}] " else "${if (e.pinned) "📌 " else ""}[${tagLabelFor(e.tag)}] "
            DisplayRow(e, prefix)
        }

        adapter.submit(displayRows)
        binding.tvLibraryEmpty.visibility = if (displayRows.isEmpty()) View.VISIBLE else View.GONE
        binding.tvLibraryEmpty.setText(if (showingHistory) R.string.empty_history else R.string.empty_bookmarks)
        binding.btnClearLibrary.visibility = if (displayRows.isEmpty()) View.INVISIBLE else View.VISIBLE
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    private data class DisplayRow(
        val entry: LibraryEntry,
        val badgePrefix: String
    )

    private class LibraryAdapter(
        private val onOpen: (LibraryEntry) -> Unit,
        private val onLongPress: (LibraryEntry) -> Unit,
        private val onDelete: (LibraryEntry) -> Unit
    ) : RecyclerView.Adapter<LibraryAdapter.VH>() {

        private var items: List<DisplayRow> = emptyList()
        private val fmt = SimpleDateFormat("dd/MM HH:mm", Locale.getDefault())

        fun submit(data: List<DisplayRow>) {
            items = data
            notifyDataSetChanged()
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_library, parent, false)
            return VH(v)
        }

        override fun onBindViewHolder(holder: VH, position: Int) {
            val row = items[position]
            val e = row.entry
            holder.title.text = e.title
            val dateStr = if (e.timestamp > 0L) " · ${fmt.format(Date(e.timestamp))}" else ""
            val trStr = if (e.translatedImages > 0) " · Đã dịch ${e.translatedImages} ảnh" else ""
            holder.meta.text = "${row.badgePrefix}${e.domain}$dateStr$trStr"
            holder.itemView.setOnClickListener { onOpen(e) }
            holder.itemView.setOnLongClickListener {
                onLongPress(e)
                true
            }
            holder.delBtn.setOnClickListener { onDelete(e) }
        }

        override fun getItemCount(): Int = items.size

        class VH(v: View) : RecyclerView.ViewHolder(v) {
            val title: TextView = v.findViewById(R.id.tv_lib_title)
            val meta: TextView = v.findViewById(R.id.tv_lib_meta)
            val delBtn: ImageButton = v.findViewById(R.id.btn_lib_delete)
        }
    }
}
