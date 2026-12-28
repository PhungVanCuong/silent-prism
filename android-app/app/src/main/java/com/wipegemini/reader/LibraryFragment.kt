package com.wipegemini.reader

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageButton
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.tabs.TabLayout
import com.wipegemini.reader.databinding.FragmentLibraryBinding
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class LibraryFragment : Fragment() {

    private var _binding: FragmentLibraryBinding? = null
    private val binding get() = _binding!!
    private lateinit var adapter: LibraryAdapter
    private var showingBookmarks = false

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
            onDelete = { entry ->
                val store = (requireActivity().application as WipeApp).dataStore
                if (showingBookmarks) store.removeBookmark(entry.url) else store.removeHistory(entry.url)
                reloadList()
            }
        )
        binding.rvLibrary.layoutManager = LinearLayoutManager(requireContext())
        binding.rvLibrary.adapter = adapter

        binding.tabLibrary.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab?) {
                showingBookmarks = (tab?.position ?: 0) == 1
                reloadList()
            }

            override fun onTabUnselected(tab: TabLayout.Tab?) {}
            override fun onTabReselected(tab: TabLayout.Tab?) {}
        })

        binding.btnClearLibrary.setOnClickListener {
            val store = (requireActivity().application as WipeApp).dataStore
            if (showingBookmarks) store.clearBookmarks() else store.clearHistory()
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

    private fun reloadList() {
        val store = (requireActivity().application as WipeApp).dataStore
        val list = if (showingBookmarks) store.getBookmarks() else store.getHistory()
        adapter.submit(list)
        binding.tvLibraryEmpty.visibility = if (list.isEmpty()) View.VISIBLE else View.GONE
        binding.tvLibraryEmpty.setText(if (showingBookmarks) R.string.empty_bookmarks else R.string.empty_history)
        binding.btnClearLibrary.visibility = if (list.isEmpty()) View.INVISIBLE else View.VISIBLE
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    private class LibraryAdapter(
        private val onOpen: (LibraryEntry) -> Unit,
        private val onDelete: (LibraryEntry) -> Unit
    ) : RecyclerView.Adapter<LibraryAdapter.VH>() {

        private var items: List<LibraryEntry> = emptyList()
        private val fmt = SimpleDateFormat("dd/MM HH:mm", Locale.getDefault())

        fun submit(data: List<LibraryEntry>) {
            items = data
            notifyDataSetChanged()
        }

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
            val v = LayoutInflater.from(parent.context).inflate(R.layout.item_library, parent, false)
            return VH(v)
        }

        override fun onBindViewHolder(holder: VH, position: Int) {
            val e = items[position]
            holder.title.text = e.title
            val dateStr = if (e.timestamp > 0L) " · ${fmt.format(Date(e.timestamp))}" else ""
            holder.meta.text = "${e.domain}$dateStr"
            holder.itemView.setOnClickListener { onOpen(e) }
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
