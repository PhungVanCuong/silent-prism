/**
 * Smart text batching (1500–2500 chars) for DOM translation and
 * Rolling Context Buffer (12–15 recent lines) for comic continuity.
 */

export function buildTextBatches(items, options = {}) {
  const maxChars = Math.max(400, Number(options.maxChars) || 2200);
  const maxItems = Math.max(1, Number(options.maxItems) || 24);
  const batches = [];

  let current = [];
  let charCount = 0;

  for (const item of items || []) {
    const text = String(item?.text ?? "").trim();
    if (!text) continue;
    const len = text.length;

    if (current.length > 0 && (charCount + len > maxChars || current.length >= maxItems)) {
      batches.push(current);
      current = [];
      charCount = 0;
    }

    current.push({ ...item, text });
    charCount += len;

    // A single very large block flushes immediately as its own batch
    if (len >= maxChars) {
      batches.push(current);
      current = [];
      charCount = 0;
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Rolling Context Buffer maintaining the most recent dialogue lines
 * across panels/pages of the current chapter so pronouns and tone stay coherent.
 */
export class RollingContextBuffer {
  constructor(maxLines = 14) {
    this.maxLines = Math.max(1, Math.min(30, Number(maxLines) || 14));
    this.entries = [];
  }

  pushLines(lines) {
    for (const line of lines || []) {
      const original = String(line?.original ?? "").trim();
      const translated = String(line?.translated ?? "").trim();
      if (!translated) continue;
      // Skip pure short SFX noise unless dialogue
      if (line?.type === "sfx" && translated.length <= 6) continue;
      const last = this.entries[this.entries.length - 1];
      if (last && last.original === original && last.translated === translated) continue;
      this.entries.push({ original, translated });
    }
    if (this.entries.length > this.maxLines) {
      this.entries = this.entries.slice(this.entries.length - this.maxLines);
    }
  }

  getLines() {
    return this.entries.slice();
  }

  formatForPrompt() {
    if (this.entries.length === 0) return "";
    return this.entries
      .map((e, idx) => (e.original ? `${idx + 1}. "${e.original}" -> "${e.translated}"` : `${idx + 1}. "${e.translated}"`))
      .join("\n");
  }

  reset() {
    this.entries = [];
  }
}
