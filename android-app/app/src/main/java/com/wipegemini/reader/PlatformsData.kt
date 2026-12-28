package com.wipegemini.reader

data class ComicPlatform(
    val name: String,
    val url: String,
    val category: String,
    val badge: String,
    val accentHex: String,
    val tags: List<String>
)

object PlatformsData {
    val ALL_PLATFORMS: List<ComicPlatform> = listOf(
        ComicPlatform("MANGA Plus", "https://mangaplus.shueisha.co.jp/", "Manga", "M", "#EF4444", listOf("Wipe", "TTS")),
        ComicPlatform("Shonen Jump+", "https://shonenjumpplus.com/", "Manga", "J", "#F97316", listOf("Wipe", "TTS")),
        ComicPlatform("MangaDex", "https://mangadex.org/", "Manga", "D", "#F59E0B", listOf("Wipe", "WARP")),
        ComicPlatform("WEBTOON", "https://www.webtoons.com/en/", "Webtoon", "W", "#10B981", listOf("Gộp 4", "TTS")),
        ComicPlatform("Qidian", "https://www.qidian.com/", "Novel", "Q", "#3B82F6", listOf("Novel", "Trung")),
        ComicPlatform("Bato.to", "https://bato.to/", "Manhwa", "B", "#8B5CF6", listOf("Wipe", "Gộp 4")),
        ComicPlatform("ComicK", "https://comick.io/", "Comic", "C", "#10B981", listOf("Wipe", "TTS")),
        ComicPlatform("Rawkuma", "https://rawkuma.com/", "Manga Raw", "R", "#EC4899", listOf("Wipe", "Nhật")),
        ComicPlatform("Naver Webtoon", "https://comic.naver.com/", "Manhwa", "N", "#22C55E", listOf("Gộp 4", "Hàn")),
        ComicPlatform("KakaoPage", "https://page.kakao.com/", "Manhwa", "K", "#FACC15", listOf("Gộp 4", "TTS")),
        ComicPlatform("Asura Scans", "https://asuracomic.net/", "Manhwa", "A", "#6366F1", listOf("Gộp 4", "TTS")),
        ComicPlatform("LuaComic", "https://luacomic.org/", "Manhwa", "L", "#14B8A6", listOf("Wipe", "Gộp 4")),
        ComicPlatform("Pixiv Comic", "https://comic.pixiv.net/", "Manga", "P", "#0EA5E9", listOf("Wipe", "Nhật")),
        ComicPlatform("Syosetu", "https://syosetu.com/", "Novel", "S", "#38BDF8", listOf("Novel", "Nhật")),
        ComicPlatform("69Shuba", "https://www.69shuba.com/", "Novel", "69", "#FB7185", listOf("Novel", "Trung")),
        ComicPlatform("NovelUpdates", "https://www.novelupdates.com/", "Novel", "NU", "#A78BFA", listOf("Novel", "Anh"))
    )
}
