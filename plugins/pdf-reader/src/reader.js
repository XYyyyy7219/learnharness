import { citationLabel, exactQuoteRange, MAX_QUOTE, parseCitation } from "./citations.js";
import { createRangeTransport, identifyFile, readFirstChunk } from "./file-source.js";
import { mountRegions } from "./regions.js";

const assets = new URL("./", import.meta.url);
let libraries;
function loadLibraries() {
  libraries ??= import("./pdf.js").then(async pdf => {
    pdf.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.js", assets).href;
    return [pdf, await import("./pdf_viewer.js")];
  }).catch(error => {
    libraries = undefined;
    throw error;
  });
  return libraries;
}

function add(parent, tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  parent.append(el);
  return el;
}

function button(parent, name, action) {
  const el = add(parent, "button", name);
  el.type = "button";
  el.addEventListener("click", action);
  return el;
}

export function mountReader(root, session, ctx, signal, excerpt, citationResolved, recent) {
  const reader = add(root, "div", "", "pdf-reader");
  const bar = add(reader, "div", "", "pdf-reader-tools");
  const tabsBar = add(reader, "div", "", "pdf-reader-tabs");
  tabsBar.setAttribute("role", "group");
  tabsBar.setAttribute("aria-label", "PDF 标签页");
  const fileInput = add(bar, "input");
  fileInput.type = "file";
  fileInput.accept = ".pdf,application/pdf";
  fileInput.hidden = true;
  const select = button(bar, "打开 PDF", () => fileInput.click());
  const filename = add(bar, "span", "", "pdf-reader-filename");
  const closeSingle = button(bar, "×", () => { if (tabs.length === 1) closeTab(tabs[0]); });
  closeSingle.hidden = true;
  const controls = add(bar, "div", "", "pdf-reader-controls");
  const previous = button(controls, "上一页", () => viewer.previousPage());
  const page = add(controls, "input");
  page.type = "number";
  page.min = "1";
  page.setAttribute("aria-label", "页码");
  const total = add(controls, "span", "/ 0");
  const next = button(controls, "下一页", () => viewer.nextPage());
  const zoomOut = button(controls, "缩小", () => zoom(1 / 1.2));
  const zoomIn = button(controls, "放大", () => zoom(1.2));
  const zoomModes = add(controls, "select");
  zoomModes.setAttribute("aria-label", "缩放方式");
  for (const [value, label] of [["page-width", "适合宽度"], ["page-fit", "适合页面"], ["custom", "自定义缩放"]]) {
    const option = add(zoomModes, "option", label);
    option.value = value;
    if (value === "custom") option.disabled = true;
  }
  const outlineButton = button(controls, "目录", () => void showOutline());
  const searchButton = button(controls, "搜索", () => toggleSearch());
  const layout = add(bar, "select");
  layout.setAttribute("aria-label", "阅读布局");
  for (const [value, name] of [["continuous", "连续"], ["single", "单页"], ["spread", "双页"]]) {
    add(layout, "option", name).value = value;
  }
  const printed = button(bar, "书页", () => {
    mapping.hidden = !mapping.hidden;
    if (!mapping.hidden) {
      numberOnPage.value = "";
      numberOnPage.focus();
    }
  });
  printed.title = "设置当前 PDF 页对应的教材印刷页码";
  const mapping = add(reader, "form", "", "pdf-reader-tools");
  mapping.hidden = true;
  const mappingLabel = add(mapping, "span");
  const numberOnPage = add(mapping, "input");
  numberOnPage.type = "number";
  numberOnPage.min = "1";
  numberOnPage.max = "1000000";
  numberOnPage.required = true;
  numberOnPage.setAttribute("aria-label", "当前教材页码");
  add(mapping, "button", "应用").type = "submit";
  button(mapping, "重置", () => setOffset(undefined));
  button(mapping, "取消", () => { mapping.hidden = true; });
  mapping.addEventListener("submit", e => {
    e.preventDefault();
    if (documentReady && numberOnPage.checkValidity()) setOffset(Number(numberOnPage.value) - viewer.currentPageNumber);
  });
  const searchBar = add(reader, "div", "", "pdf-reader-tools pdf-reader-search");
  searchBar.hidden = true;
  const search = add(searchBar, "input");
  search.type = "search";
  search.placeholder = "搜索 PDF 文本";
  search.setAttribute("aria-label", "搜索 PDF 文本");
  button(searchBar, "上一处", () => find(true, true));
  button(searchBar, "下一处", () => find(false, true));
  const hits = add(searchBar, "span");
  hits.setAttribute("aria-live", "polite");
  button(searchBar, "关闭搜索", () => toggleSearch(false));
  const excerptBar = add(reader, "div", "", "pdf-reader-tools");
  const previewButton = button(excerptBar, "引用所选文字", previewSelection);
  previewButton.disabled = true;
  previewButton.hidden = !excerpt;
  previewButton.addEventListener("pointerdown", event => event.preventDefault(), { signal });
  const copyFormat = button(excerptBar, "复制页码与文件标识", async () => {
    if (!documentReady) return;
    const data = currentCitation();
    try { await navigator.clipboard.writeText(JSON.stringify(data)); notice.textContent = "已复制当前页的文件标识和物理页码。"; }
    catch { notice.textContent = "无法访问剪贴板。可通过「引用所选文字」使用当前页标识。"; }
  });
  copyFormat.disabled = true;
  // Only the open teaching session can subscribe to the visible page.
  // No file object, path or page text crosses the panel boundary.
  const listeners = new Set();
  let visiblePage;
  const source = {
    session,
    getSnapshot: () => visiblePage,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const lessons = button(excerptBar, "本页讲解", () => {
    if (!visiblePage) return;
    if (reader.dispatchEvent(new CustomEvent("lh:pdf-lessons", { bubbles: true, cancelable: true, detail: source })))
      notice.textContent = "当前会话暂时无法打开学习目录。";
  });
  lessons.hidden = !recent?.teaching;
  lessons.title = "查看这页对应的讲解，或从学习目录关联";
  const editor = add(reader, "form", "", "pdf-reader-excerpt");
  editor.hidden = true;
  const excerptLabel = add(editor, "p");
  const quoteEdit = add(editor, "textarea");
  quoteEdit.setAttribute("aria-label", "待发送的教材摘录");
  quoteEdit.maxLength = MAX_QUOTE;
  const printPage = add(editor, "input");
  printPage.setAttribute("aria-label", "印刷页码");
  printPage.maxLength = 80;
  printPage.placeholder = "印刷页码，可选";
  const optLabel = add(editor, "label");
  const requestFormat = add(optLabel, "input");
  requestFormat.type = "checkbox";
  optLabel.append(" 同时说明可点击引用格式");
  const actions = add(editor, "div", "", "pdf-reader-controls");
  const confirmExcerpt = add(actions, "button", "加入下一条会话消息");
  confirmExcerpt.type = "submit";
  button(actions, "取消", () => { editor.hidden = true; selected = undefined; preview = undefined; });
  const queued = add(excerptBar, "span");
  const cancelExcerpt = button(excerptBar, "移除待发送摘录", () => {
    excerpt.cancel();
    showPending(false);
  });
  cancelExcerpt.hidden = true;
  const notice = add(reader, "div", "选择要阅读的 PDF。", "pdf-reader-notice");
  notice.setAttribute("role", "status");
  const cancelJump = button(reader, "取消待定位", () => {
    if (pendingCitation) citationResolved(pendingCitation);
    pendingCitation = undefined;
    cancelJump.hidden = true;
    notice.textContent = documentReady ? "" : "选择要阅读的 PDF。";
  });
  cancelJump.hidden = true;
  cancelJump.style.alignSelf = "flex-start";
  const body = add(reader, "div", "", "pdf-reader-body");
  const outline = add(body, "nav", "", "pdf-reader-outline");
  outline.hidden = true;
  outline.setAttribute("aria-label", "PDF 目录");
  const scroller = add(body, "div", "", "pdf-reader-scroller");
  scroller.tabIndex = 0;
  scroller.setAttribute("aria-label", "PDF 正文");
  const pages = add(scroller, "div", "", "pdfViewer");
  const viewerLifetime = new AbortController();
  let viewer, linkService, eventBus, task, pdfDocument, fileId;
  let generation = 0;
  let documentLifetime;
  const tabs = [];
  let activeTab;
  let pendingCitation;
  let highlightCitation;
  let selected;
  let preview;
  const highlightKey = "pdf-reader-citation";
  let writes = Promise.resolve();
  let modes, location, offset, labels, resizeFrame;
  const regions = mountRegions({ reader, pages, body, controls: excerptBar, notice, ctx, session, signal: viewerLifetime.signal,
    label: number => citationLabel(currentCitation(number)),
    jump(number, rect) {
      goTo(number);
      const page = viewer.getPageView(number - 1);
      if (!page) return;
      const [x, y] = page.viewport.convertToPdfPoint(rect[0] * page.width, Math.max(0, rect[1] * page.height - 48));
      restore(number, [x, y]);
    },
  });

  function printedPage(number) {
    if (offset !== undefined) return number + offset > 0 ? String(number + offset) : "";
    return labels?.[number - 1]?.slice(0, 80) || "";
  }
  function setOffset(value) {
    offset = value;
    mapping.hidden = true;
    regions.showList();
    changed();
    save();
  }
  function setLayout() {
    viewer.spreadMode = layout.value === "spread" ? modes.SpreadMode.ODD : modes.SpreadMode.NONE;
    viewer.scrollMode = layout.value === "single" ? modes.ScrollMode.PAGE : modes.ScrollMode.VERTICAL;
  }
  function restore(number, point) {
    if (!documentReady) return;
    if (point) viewer.scrollPageIntoView({ pageNumber: number, destArray: [null, { name: "XYZ" }, ...point, null],
      ignoreDestinationZoom: true, allowNegativeOffset: true });
    else viewer.currentPageNumber = number;
    viewer.update();
  }
  layout.addEventListener("change", () => {
    if (!documentReady) return;
    const anchor = location;
    const number = viewer.currentPageNumber;
    setLayout();
    restore(number, anchor?.pageNumber === number ? [anchor.left, anchor.top] : undefined);
    changed();
  });
  const resize = new ResizeObserver(entries => {
    if (!documentReady || !entries[0]?.contentRect.width) return;
    const scale = viewer.currentScaleValue;
    if (scale !== "page-width" && scale !== "page-fit") return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (documentReady && viewer.currentScaleValue === scale) viewer.currentScaleValue = scale;
    });
  });
  resize.observe(scroller);

  function showPending(value) {
    queued.textContent = value ? "已准备摘录，使用会话输入框发送。" : "";
    cancelExcerpt.hidden = !value;
  }

  function closeTab(tab) {
    const index = tabs.indexOf(tab);
    if (index < 0) return;
    tabs.splice(index, 1);
    if (tab === activeTab) {
      const next = tabs[index] ?? tabs[index - 1];
      if (next) void openFile(next);
      else {
        ++generation;
        release();
        recent?.remember(null);
        activeTab = undefined;
        filename.textContent = filename.title = "";
        notice.textContent = "选择要阅读的 PDF。";
      }
    }
    renderTabs();
  }

  function renderTabs() {
    tabsBar.replaceChildren();
    closeSingle.hidden = tabs.length !== 1;
    if (tabs.length < 2) {
      if (tabs.length) closeSingle.setAttribute("aria-label", "关闭 " + tabs[0].file.name);
      return;
    }
    for (const tab of tabs) {
      const group = add(tabsBar, "div", "", "pdf-reader-tab");
      const control = button(group, tab.file.name, () => {
        if (tab !== activeTab) void openFile(tab);
      });
      control.title = tab.file.name;
      control.setAttribute("aria-pressed", String(tab === activeTab));
      const close = button(group, "×", () => closeTab(tab));
      close.setAttribute("aria-label", "关闭 " + tab.file.name);
    }
  }

  function currentCitation(pageNumber = viewer.currentPageNumber) {
    const label = printedPage(pageNumber);
    return { file: fileId, name: activeTab.file.name, page: pageNumber, ...(label ? { printed: label } : {}) };
  }

  function readSelection() {
    const selection = document.getSelection();
    const parent = node => node?.nodeType === 1 ? node : node?.parentElement;
    const firstPage = parent(selection?.anchorNode)?.closest(".textLayer")?.closest("[data-page-number]");
    const lastPage = parent(selection?.focusNode)?.closest(".textLayer")?.closest("[data-page-number]");
    const text = selection?.toString().trim();
    const pageNumber = Number(firstPage?.dataset.pageNumber);
    selected = documentReady && firstPage && firstPage === lastPage && pages.contains(firstPage) && text &&
      text.length <= MAX_QUOTE && Number.isInteger(pageNumber)
      ? { citation: currentCitation(pageNumber), text } : undefined;
    previewButton.disabled = !selected;
    regions.selectText(selected, selected && selection.rangeCount ? selection.getRangeAt(0) : null, firstPage);
  }
  document.addEventListener("selectionchange", readSelection, { signal: viewerLifetime.signal });

  function previewSelection() {
    if (!selected || !excerpt) return;
    preview = selected;
    excerptLabel.textContent = preview.citation.name + " · " + citationLabel(preview.citation);
    quoteEdit.value = preview.text;
    printPage.value = preview.citation.printed || "";
    requestFormat.checked = false;
    editor.hidden = false;
    quoteEdit.focus();
  }

  editor.addEventListener("submit", event => {
    event.preventDefault();
    const value = quoteEdit.value.trim();
    if (!excerpt || !preview || !value || value.length > MAX_QUOTE) return;
    excerpt.stage({ ...preview.citation, printed: printPage.value.trim() || undefined },
      value, requestFormat.checked, () => showPending(false));
    editor.hidden = true;
    preview = undefined;
    showPending(true);
  }, { signal: viewerLifetime.signal });

  function highlight(pageNumber, rendered = false) {
    const cite = highlightCitation;
    if (!cite || cite.page !== pageNumber || !cite.quote || !documentReady) return;
    const layer = pages.querySelector('[data-page-number="' + pageNumber + '"] .textLayer');
    if (!layer || (!rendered && !layer.classList.contains("highlighter-enabled") && !layer.querySelector("span"))) return;
    const range = exactQuoteRange(layer, cite.quote);
    if (!range || !CSS.highlights || !globalThis.Highlight) {
      notice.textContent = citationLabel(cite) + "。当前页没有可唯一匹配的文本，已定位到页面。";
      return;
    }
    CSS.highlights.set(highlightKey, new Highlight(range));
    const rect = range.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (rect.height && (rect.top < view.top || rect.bottom > view.bottom))
      scroller.scrollTop += rect.top - view.top - Math.min(80, view.height / 4);
    notice.textContent = citationLabel(cite) + " · 已高亮匹配原文";
  }

  function applyCitation(citation) {
    CSS.highlights?.delete(highlightKey);
    pendingCitation = undefined;
    cancelJump.hidden = true;
    citationResolved(citation);
    if (citation.page > pdfDocument.numPages) {
      notice.textContent = "引用的物理页码超出这份 PDF 的页数。";
      return;
    }
    highlightCitation = citation;
    goTo(citation.page);
    notice.textContent = citationLabel(citation) + (citation.quote ? " · 正在定位原文…" : "");
    highlight(citation.page);
  }

  function promptForFile(citation, mismatch = false) {
    notice.textContent = (mismatch ? "文件标识不匹配。" : "") + "请打开对应的原始 PDF。" +
      (citation.name ? " " + citation.name : "") + " · " + citationLabel(citation);
    cancelJump.hidden = false;
  }

  function jump(citation) {
    pendingCitation = citation;
    const match = tabs.find(tab => tab.key === citation.file);
    if (!match) return promptForFile(citation);
    if (activeTab === match && documentReady) applyCitation(citation);
    else if (activeTab !== match || !documentLifetime) void openFile(match);
  }
  reader.addEventListener("lh:pdf-jump", event => {
    if (event.target !== reader || event.detail?.session !== session || !recent?.teaching) return;
    const citation = parseCitation(event.detail.source);
    if (!citation) return;
    event.preventDefault();
    jump(citation);
  }, { signal: viewerLifetime.signal });
  let documentReady = false;
  let dirty = false;
  let disposed = false;
  let timer;
  let findTimer;
  let zoomFrame;

  function updateControls() {
    const current = viewer?.currentPageNumber ?? 0;
    copyFormat.disabled = !documentReady;
    [page, zoomOut, zoomIn, zoomModes, outlineButton, searchButton, layout, printed].forEach(el => { el.disabled = !documentReady; });
    const label = documentReady && printedPage(current);
    lessons.disabled = !documentReady;
    if (recent?.teaching && (documentReady
      ? visiblePage?.file !== fileId || visiblePage?.page !== current || visiblePage?.printed !== (label || undefined)
      : visiblePage !== undefined)) {
      visiblePage = documentReady ? Object.freeze(currentCitation(current)) : undefined;
      for (const notify of listeners) notify();
    }
    printed.textContent = label ? "书页 " + label : "书页";
    mappingLabel.textContent = "PDF " + current + " 对应印刷页";
    previous.disabled = !documentReady || current <= 1;
    next.disabled = !documentReady || current >= pdfDocument?.numPages;
    page.value = documentReady ? String(current) : "";
    total.textContent = "/ " + (pdfDocument?.numPages ?? 0);
    if (pdfDocument) page.max = String(pdfDocument.numPages);
    if (documentReady) {
      const value = viewer.currentScaleValue;
      zoomModes.value = value === "page-width" || value === "page-fit" ? value : "custom";
      zoomModes.options[2].textContent = Math.round(viewer.currentScale * 100) + "%";
    }
  }
  updateControls();

  function save() {
    clearTimeout(timer);
    if (!documentReady || !fileId || !dirty) return;
    dirty = false;
    const rawScale = viewer.currentScaleValue;
    const scale = rawScale === "page-width" || rawScale === "page-fit" ? rawScale : viewer.currentScale;
    // PDF.js reports the first visible page for its XYZ point. While
    // straddling a page break this can differ from the active page field.
    const point = location && [location.left, location.top].every(Number.isFinite)
      ? [location.left, location.top] : undefined;
    const position = { session, file: fileId, name: activeTab.file.name, page: viewer.currentPageNumber, scale, layout: layout.value,
      ...(point ? { point, anchorPage: location.pageNumber } : {}), ...(offset !== undefined ? { offset } : {}) };
    activeTab.position = position;
    recent?.remember(activeTab);
    writes = writes.then(() => ctx.call("save", position)).catch(() => {
      if (!disposed) notice.textContent = "无法保存当前阅读位置。";
    });
  }

  function changed() {
    updateControls();
    if (!documentReady) return;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(save, 150);
  }

  function release() {
    save();
    documentReady = false;
    regions.reset();
    mapping.hidden = true;
    location = offset = labels = undefined;
    cancelAnimationFrame(resizeFrame);
    fileId = undefined;
    documentLifetime?.abort();
    documentLifetime = undefined;
    highlightCitation = selected = preview = undefined;
    CSS.highlights?.delete(highlightKey);
    previewButton.disabled = true;
    editor.hidden = true;
    clearTimeout(findTimer);
    cancelAnimationFrame(zoomFrame);
    if (viewer?.pdfDocument) viewer.setDocument(null);
    linkService?.setDocument(null);
    const oldTask = task;
    task = undefined;
    if (oldTask) void oldTask.destroy().catch(() => {});
    pdfDocument = undefined;
    outline.replaceChildren();
    outline.hidden = true;
    search.value = "";
    hits.textContent = "";
    searchBar.hidden = true;
    updateControls();
  }

  function goTo(value) {
    if (documentReady && Number.isInteger(value) && value >= 1 && value <= pdfDocument.numPages) {
      location = undefined;
      viewer.currentPageNumber = value;
      viewer.update();
      save();
    } else updateControls();
  }

  function zoom(factor) {
    const previousPage = viewer.currentPageNumber;
    const anchor = location;
    viewer.currentScaleValue = Math.min(6, Math.max(0.1, viewer.currentScale * factor));
    cancelAnimationFrame(zoomFrame);
    zoomFrame = requestAnimationFrame(() => {
      if (documentReady) restore(previousPage, anchor?.pageNumber === previousPage ? [anchor.left, anchor.top] : undefined);
    });
    save();
  }

  function toggleSearch(open = searchBar.hidden) {
    searchBar.hidden = !open;
    if (open) search.focus();
    else {
      eventBus?.dispatch("findbarclose", { source: reader });
      searchButton.focus();
    }
  }

  function find(previousMatch = false, again = false) {
    if (!documentReady) return;
    eventBus.dispatch("find", {
      source: reader, type: again ? "again" : "", query: search.value,
      caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: previousMatch,
      matchDiacritics: false,
    });
  }

  async function showOutline() {
    outline.hidden = !outline.hidden;
    if (outline.hidden || outline.childNodes.length || !pdfDocument) return;
    const documentAtOpen = pdfDocument;
    const placeholder = add(outline, "p", "正在加载目录…");
    try {
      const entries = await documentAtOpen.getOutline();
      if (pdfDocument !== documentAtOpen) return;
      outline.replaceChildren();
      if (!entries?.length) {
        add(outline, "p", "这份 PDF 没有内置目录。");
        return;
      }
      function appendItems(items, container) {
        const list = add(container, "ul");
        for (const entry of items) {
          const item = add(list, "li");
          if (entry.dest) {
            button(item, entry.title || "未命名章节", () => {
              if (pdfDocument === documentAtOpen) void linkService.goToDestination(entry.dest).catch(() => {
                notice.textContent = "无法跳转到该目录项。";
              });
            });
          } else add(item, "span", entry.title);
          if (entry.items.length) appendItems(entry.items, item);
        }
      }
      appendItems(entries, outline);
    } catch {
      placeholder.textContent = "无法读取 PDF 目录。";
    }
  }

  async function openFile(tab) {
    const attempt = ++generation;
    const current = () => !disposed && attempt === generation;
    release();
    activeTab = tab;
    const file = tab.file;
    documentLifetime = new AbortController();
    const docSignal = documentLifetime.signal;
    renderTabs();
    filename.textContent = file.name;
    filename.title = file.name;
    notice.textContent = "正在打开 PDF…";
    try {
      const [pdf, views] = await loadLibraries();
      const bytes = await readFirstChunk(file);
      if (!current()) return;
      if (!viewer) {
        modes = views;
        eventBus = new views.EventBus();
        linkService = new views.PDFLinkService({ eventBus });
        linkService.externalLinkEnabled = false;
        const findController = new views.PDFFindController({ eventBus, linkService });
        viewer = new views.PDFViewer({
          container: scroller, viewer: pages, eventBus, linkService, findController,
          annotationMode: pdf.AnnotationMode.DISABLE, enableAutoLinking: false,
          maxCanvasPixels: 9000000, maxCanvasDim: 4096, abortSignal: viewerLifetime.signal,
        });
        linkService.setViewer(viewer);
        eventBus.on("pagechanging", () => { location = undefined; changed(); }, { signal: viewerLifetime.signal });
        eventBus.on("scalechanging", changed, { signal: viewerLifetime.signal });
        eventBus.on("pagerendered", ({ pageNumber }) => regions.paint(pageNumber), { signal: viewerLifetime.signal });
        eventBus.on("updateviewarea", event => {
          if (!documentReady || !event.location) return;
          location = event.location;
          dirty = true;
          clearTimeout(timer);
          timer = setTimeout(save, 260);
        }, { signal: viewerLifetime.signal });
        eventBus.on("textlayerrendered", ({ pageNumber }) => highlight(pageNumber, true), { signal: viewerLifetime.signal });
        eventBus.on("updatefindmatchescount", ({ matchesCount }) => {
          hits.textContent = matchesCount.total ? matchesCount.current + " / " + matchesCount.total : "";
        }, { signal: viewerLifetime.signal });
        eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => {
          hits.textContent = state === views.FindState.NOT_FOUND ? "无匹配文本" :
            (matchesCount?.total ? matchesCount.current + " / " + matchesCount.total : "搜索中…");
        }, { signal: viewerLifetime.signal });
      }
      const transport = createRangeTransport(pdf, file, bytes.slice(), () => {
        if (!current()) return;
        ++generation;
        release();
        notice.textContent = "读取失败，请重新选择 PDF。";
      });
      task = pdf.getDocument({
        range: transport, disableStream: true, disableAutoFetch: true,
        cMapUrl: new URL("cmaps/", assets).href, cMapPacked: true,
        standardFontDataUrl: new URL("standard_fonts/", assets).href,
        wasmUrl: new URL("wasm/", assets).href,
        iccUrl: new URL("iccs/", assets).href, isEvalSupported: false, enableXfa: false,
      });
      const doc = await task.promise;
      if (!current()) return;
      const key = await identifyFile(file, doc.fingerprints[0], bytes);
      if (!current()) return;
      const duplicate = tabs.find(entry => entry !== tab && entry.key === key);
      if (duplicate) {
        tabs.splice(tabs.indexOf(tab), 1);
        void openFile(duplicate);
        return;
      }
      if (tab.key !== key) tab.position = undefined;
      tab.key = key;
      const position = tab.position ?? await ctx.call("position", { session, file: key }).catch(() => null);
      if (!current()) return;
      pdfDocument = doc;
      fileId = key;
      const initialized = () => {
        if (!current()) return;
        const scale = position?.scale ?? "page-width";
        layout.value = position?.layout ?? "continuous";
        offset = position?.offset;
        setLayout();
        viewer.currentScaleValue = scale;
        documentReady = true;
        restore(Math.min(doc.numPages, position?.anchorPage ?? position?.page ?? 1), position?.point);
        regions.open(doc, key);
        void doc.getPageLabels().then(value => {
          if (!current() || !value) return;
          labels = value;
          updateControls();
          regions.showList();
        }).catch(() => {});
        notice.textContent = "";
        updateControls();
        if (pendingCitation?.file === key) applyCitation(pendingCitation);
        else if (pendingCitation) promptForFile(pendingCitation, true);
        dirty = true;
        save();
      };
      eventBus.on("pagesinit", initialized, { once: true, signal: docSignal });
      linkService.setDocument(doc);
      viewer.setDocument(doc);
      void viewer.pagesPromise?.catch(() => {
        if (!current()) return;
        release();
        notice.textContent = "无法渲染此 PDF 的页面。";
      });
    } catch (error) {
      if (!current()) return;
      release();
      notice.textContent = error?.name === "PasswordException" ? "此 PDF 需要密码。" : "无法打开 PDF。请检查文件后重试。";
    }
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) {
      const tab = { file };
      tabs.push(tab);
      void openFile(tab);
    }
  });
  page.addEventListener("change", () => goTo(Number(page.value)));
  zoomModes.addEventListener("change", () => { viewer.currentScaleValue = zoomModes.value; save(); });
  search.addEventListener("input", () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(() => find(), 140);
  });
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      find(event.shiftKey, true);
    }
  });
  reader.addEventListener("keydown", event => {
    if (documentReady && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      toggleSearch(true);
    }
  });
  if (recent?.last) {
    tabs.push(recent.last);
    void openFile(recent.last);
  }
  void ctx.call("position", { session }).then(recent => {
    if (!disposed && !generation && !pendingCitation && recent) notice.textContent = "上次阅读 " + recent.name + " · 第 " + recent.page + " 页。重新选择该文件即可继续。";
  }).catch(() => {});
  select.title = "在本机选择 PDF";
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    release();
    resize.disconnect();
    viewerLifetime.abort();
    listeners.clear();
    signal.removeEventListener("abort", dispose);
    tabs.length = 0;
    activeTab = pendingCitation = undefined;
    reader.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return { dispose, jump };
}
