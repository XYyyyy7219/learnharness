import { citationLabel, exactQuoteRange, MAX_QUOTE } from "./citations.js";
import { createRangeTransport, identifyFile, readFirstChunk } from "./file-source.js";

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

export function mountReader(root, session, ctx, signal, excerpt, citationResolved) {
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
  const controls = add(bar, "div", "", "pdf-reader-controls");
  const previous = button(controls, "上一页", () => goTo(viewer.currentPageNumber - 1));
  const page = add(controls, "input");
  page.type = "number";
  page.min = "1";
  page.setAttribute("aria-label", "页码");
  const total = add(controls, "span", "/ 0");
  const next = button(controls, "下一页", () => goTo(viewer.currentPageNumber + 1));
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

  function showPending(value) {
    queued.textContent = value ? "已准备摘录，使用会话输入框发送。" : "";
    cancelExcerpt.hidden = !value;
  }

  function renderTabs() {
    tabsBar.replaceChildren();
    for (const tab of tabs) {
      const group = add(tabsBar, "div", "", "pdf-reader-tab");
      const control = button(group, tab.file.name, () => {
        if (tab !== activeTab) void openFile(tab);
      });
      control.title = tab.file.name;
      control.setAttribute("aria-pressed", String(tab === activeTab));
      const close = button(group, "×", () => {
        const index = tabs.indexOf(tab);
        tabs.splice(index, 1);
        if (tab === activeTab) {
          const next = tabs[index] ?? tabs[index - 1];
          if (next) void openFile(next);
          else {
            ++generation;
            release();
            activeTab = undefined;
            filename.textContent = "";
            notice.textContent = "选择要阅读的 PDF。";
          }
        }
        renderTabs();
      });
      close.setAttribute("aria-label", "关闭 " + tab.file.name);
    }
  }

  function currentCitation(pageNumber = viewer.currentPageNumber) {
    return { file: fileId, name: activeTab.file.name, page: pageNumber };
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
  }
  document.addEventListener("selectionchange", readSelection, { signal: viewerLifetime.signal });

  function previewSelection() {
    if (!selected || !excerpt) return;
    preview = selected;
    excerptLabel.textContent = preview.citation.name + " · " + citationLabel(preview.citation);
    quoteEdit.value = preview.text;
    printPage.value = "";
    requestFormat.checked = false;
    editor.hidden = false;
    quoteEdit.focus();
  }

  editor.addEventListener("submit", event => {
    event.preventDefault();
    const value = quoteEdit.value.trim();
    if (!excerpt || !preview || !value || value.length > MAX_QUOTE) return;
    excerpt.stage({ ...preview.citation, ...(printPage.value.trim() ? { printed: printPage.value.trim() } : {}) },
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

  function jump(citation) {
    pendingCitation = citation;
    const match = tabs.find(tab => tab.key === citation.file);
    if (!match) {
      notice.textContent = "请选择引用对应的原始 PDF。" + (citation.name ? " " + citation.name : "") +
        " · " + citationLabel(citation);
      return;
    }
    if (activeTab === match && documentReady) applyCitation(citation);
    else void openFile(match);
  }
  let documentReady = false;
  let dirty = false;
  let disposed = false;
  let timer;
  let findTimer;
  let zoomFrame;

  function updateControls() {
    const current = viewer?.currentPageNumber ?? 0;
    copyFormat.disabled = !documentReady;
    [page, zoomOut, zoomIn, zoomModes, outlineButton, searchButton].forEach(el => { el.disabled = !documentReady; });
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
    const position = { session, file: fileId, name: activeTab.file.name, page: viewer.currentPageNumber, scale };
    activeTab.position = position;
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
      viewer.currentPageNumber = value;
      save();
    } else updateControls();
  }

  function zoom(factor) {
    const previousPage = viewer.currentPageNumber;
    viewer.currentScaleValue = Math.min(6, Math.max(0.1, viewer.currentScale * factor));
    cancelAnimationFrame(zoomFrame);
    zoomFrame = requestAnimationFrame(() => {
      if (documentReady) viewer.scrollPageIntoView({ pageNumber: previousPage });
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
        eventBus.on("pagechanging", changed, { signal: viewerLifetime.signal });
        eventBus.on("scalechanging", changed, { signal: viewerLifetime.signal });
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
      tab.key = key;
      const position = tab.position ?? await ctx.call("position", { session, file: key }).catch(() => null);
      if (!current()) return;
      pdfDocument = doc;
      fileId = key;
      const initialized = () => {
        if (!current()) return;
        const scale = position?.scale ?? "page-width";
        viewer.currentScaleValue = scale;
        viewer.currentPageNumber = Math.min(doc.numPages, position?.page ?? 1);
        documentReady = true;
        notice.textContent = pendingCitation && pendingCitation.file !== key ? "此文件和待跳转引用的文件标识不一致。" : "";
        updateControls();
        if (pendingCitation?.file === key) applyCitation(pendingCitation);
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
  void ctx.call("position", { session }).then(recent => {
    if (!disposed && !generation && !pendingCitation && recent) notice.textContent = "上次阅读 " + recent.name + " · 第 " + recent.page + " 页。重新选择该文件即可继续。";
  }).catch(() => {});
  select.title = "在本机选择 PDF";
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    release();
    viewerLifetime.abort();
    signal.removeEventListener("abort", dispose);
    tabs.length = 0;
    activeTab = pendingCitation = undefined;
    reader.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return { dispose, jump };
}
