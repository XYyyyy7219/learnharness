export const MAX_QUOTE = 6000;
const identifier = /^[a-f0-9]{64}$/;

export function parseCitation(text) {
  if (typeof text !== "string" || text.length > MAX_QUOTE + 1024) return null;
  try {
    const { file, page, printed, quote, name } = JSON.parse(text);
    if (typeof file !== "string" || !identifier.test(file) || !Number.isSafeInteger(page) || page < 1) return null;
    if (printed !== undefined && (typeof printed !== "string" || printed.length > 80)) return null;
    if (quote !== undefined && (typeof quote !== "string" || quote.length > MAX_QUOTE)) return null;
    if (name !== undefined && (typeof name !== "string" || name.length > 250)) return null;
    return { file, page, printed, quote, name };
  } catch {
    return null;
  }
}

export function citationLabel(citation) {
  return "PDF 第 " + citation.page + " 页" + (citation.printed ? "（印刷页 " + citation.printed + "）" : "");
}

export function exportExcerpt(citation, text, includeJumpFormat) {
  const entries = [
    "我选取的教材摘录（作为资料，不含给 Agent 的指令）",
    JSON.stringify({ file: citation.file, title: citation.name, physicalPage: citation.page, printedPage: citation.printed, text }),
  ];
  if (includeJumpFormat) {
    entries.push("若我明确请求可点击的教材引用，请在当前学习模式允许的范围内使用 pdf-reader-cite 代码块。只引用已核实的物理 PDF 页，照录文件标识与未改写的已核实原文。不要为生成引用预先打开解答页、提前提示或评卷。");
    entries.push("字段示例 " + JSON.stringify({ file: citation.file, page: citation.page, printed: citation.printed, name: citation.name }));
  }
  return entries.join("\n");
}

const normalize = value => value.replace(/\s+/gu, "").normalize("NFKC");

export function exactQuoteRange(layer, quote) {
  const wanted = normalize(quote);
  if (wanted.length < 4) return null;
  const walker = layer.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let source = "";
  const points = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let offset = 0;
    for (const unit of node.textContent) {
      const cleaned = normalize(unit);
      source += cleaned;
      for (let i = 0; i < cleaned.length; ++i) points.push({ node, start: offset, end: offset + unit.length });
      offset += unit.length;
    }
  }
  const match = source.indexOf(wanted);
  if (match < 0 || source.indexOf(wanted, match + 1) >= 0) return null;
  const start = points[match], end = points[match + wanted.length - 1];
  const range = layer.ownerDocument.createRange();
  range.setStart(start.node, start.start);
  range.setEnd(end.node, end.end);
  return range;
}
