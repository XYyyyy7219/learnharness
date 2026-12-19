// Normalized, unscrolled page coordinates survive zoom, display DPI and panel width.
export function relativeBox(bounds, x1, y1, x2, y2) {
  if (!(bounds.width > 0 && bounds.height > 0)) return;
  const x = n => Math.max(0, Math.min(1, (n - bounds.left) / bounds.width));
  const y = n => Math.max(0, Math.min(1, (n - bounds.top) / bounds.height));
  const box = [x(Math.min(x1, x2)), y(Math.min(y1, y2)), x(Math.max(x1, x2)), y(Math.max(y1, y2))];
  if (box[2] > box[0] && box[3] > box[1]) return box;
}

export function cropGeometry(width, height, [left, top, right, bottom]) {
  const w = (right - left) * width, h = (bottom - top) * height;
  const scale = Math.min(3, 2400 / Math.max(w, h), Math.sqrt(3000000 / (w * h)));
  if (!(w > 0 && h > 0 && scale > 0)) throw new Error("无效选区");
  return { width: Math.ceil(w * scale), height: Math.ceil(h * scale), scale, dx: -width * left * scale, dy: -height * top * scale };
}

function position(element, [x, y, x2, y2]) {
  Object.assign(element.style, { left: x * 100 + "%", top: y * 100 + "%",
    width: (x2 - x) * 100 + "%", height: (y2 - y) * 100 + "%" });
}

function node(parent, tag, className, text = "") {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

function action(parent, label, run) {
  const button = node(parent, "button", "", label);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

// Render just the requested rectangle from the PDF source. Do not capture
// the desktop, neighbouring pages, text selection or existing annotations.
async function renderCrop(doc, pageNumber, box, canvas, signal) {
  const page = await doc.getPage(pageNumber);
  signal.throwIfAborted();
  const unit = page.getViewport({ scale: 1 });
  const region = cropGeometry(unit.width, unit.height, box);
  canvas.width = region.width;
  canvas.height = region.height;
  const task = page.render({ canvas, viewport: page.getViewport({ scale: region.scale }),
    transform: [1, 0, 0, 1, region.dx, region.dy], annotationMode: 0 });
  const cancel = () => task.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
  signal.throwIfAborted();
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

export function pageSurface(page) {
  return page?.querySelector(".canvasWrapper");
}

export function mountRegions({ reader, pages, body, controls, notice, ctx, session, signal, jump, label }) {
  let current, selected, drag, preview, marks = [], writing = false;
  const choose = action(controls, "框选", () => toggle(!reader.classList.contains("is-selecting")));
  choose.title = "拖动框选公式或插图，加入提问或高亮";
  const highlighter = action(controls, "高亮", () => {
    if (selected) openEditor(selected);
  });
  highlighter.title = "选中教材文字后高亮或写批注";
  highlighter.addEventListener("pointerdown", e => e.preventDefault());
  const listButton = action(controls, "批注", () => {
    drawer.hidden = !drawer.hidden;
    listButton.setAttribute("aria-expanded", String(!drawer.hidden));
    showList();
  });
  const feedback = node(body, "div", "pdf-reader-feedback");
  feedback.setAttribute("role", "status");
  let feedbackTimer;
  signal.addEventListener("abort", () => clearTimeout(feedbackTimer), { once: true });
  const drawer = node(body, "section", "pdf-reader-drawer");
  drawer.hidden = true;
  drawer.setAttribute("aria-label", "教材批注");
  const header = node(drawer, "div", "pdf-reader-row");
  node(header, "strong", "", "本教材批注");
  const closeList = () => { drawer.hidden = true; listButton.setAttribute("aria-expanded", "false"); };
  action(header, "关闭", closeList);
  const list = node(drawer, "div", "pdf-reader-list");
  const sheet = node(body, "div", "pdf-reader-sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", "选区与批注");
  const frame = node(sheet, "div", "pdf-reader-card");
  const title = node(frame, "strong", "");
  const media = node(frame, "div", "pdf-reader-media");
  const note = node(frame, "textarea", "");
  note.maxLength = 2000;
  note.placeholder = "写批注（可选，仅保存在本机）";
  note.setAttribute("aria-label", "教材批注内容");
  const status = node(frame, "div", "pdf-reader-hint");
  status.setAttribute("role", "status");
  const buttons = node(frame, "div", "pdf-reader-row");
  const attach = action(buttons, "加入提问", () => {
    if (!preview?.blob || !current) return;
    const file = new File([preview.blob], "PDF-" + preview.value.page + ".png", { type: "image/png" });
    const event = new CustomEvent("lh:pdf-region", { detail: { session, file }, bubbles: true, cancelable: true });
    if (reader.dispatchEvent(event)) {
      status.textContent = "未添加。请确认当前会话的普通输入框可用，或缩小选区后重试。";
      return;
    }
    closeEditor();
    notice.textContent = "";
  });
  attach.className = "pdf-reader-primary";
  const save = action(buttons, "保存高亮", async () => {
    if (!preview) return;
    const value = preview.value;
    await change({ ...value, action: value.id ? "edit" : "add", note: note.value.trim() });
  });
  const remove = action(buttons, "删除", () => {
    if (remove.textContent === "确认删除") void change({ action: "delete", id: preview.value.id });
    else remove.textContent = "确认删除";
  });
  const cancel = action(buttons, "取消", closeEditor);

  function closeEditor() {
    preview?.controller.abort();
    preview = undefined;
    sheet.hidden = true;
    media.replaceChildren();
    note.value = "";
  }
  function openEditor(value) {
    if (!current || writing) return;
    closeList();
    closeEditor();
    toggle(false);
    const editor = preview = { value, controller: new AbortController() };
    sheet.hidden = false;
    title.textContent = label(value.page);
    note.value = value.note || "";
    status.textContent = "";
    remove.hidden = !value.id;
    remove.textContent = "删除";
    save.textContent = value.id ? "保存修改" : "保存高亮";
    attach.hidden = !!value.quote;
    attach.disabled = true;
    if (value.quote) {
      node(media, "blockquote", "", value.quote);
      note.focus();
    } else {
      const canvas = node(media, "canvas", "");
      status.textContent = "正在生成选区…";
      cancel.focus();
      renderCrop(current.doc, value.page, value.rects[0], canvas, editor.controller.signal).then(blob => {
        if (preview !== editor || !blob) return;
        editor.blob = blob;
        attach.disabled = false;
        status.textContent = "只将选区图片加入输入框，发送前可以移除。";
      }).catch(() => {
        if (preview === editor) status.textContent = "无法生成图片。可保存高亮或重新框选。";
      });
    }
  }

  function showList() {
    list.replaceChildren();
    if (drawer.hidden) return;
    if (!marks.length) node(list, "p", "pdf-reader-hint", "先框选区域或选中文字，再保存高亮。");
    for (const mark of marks) {
      const item = node(list, "div", "pdf-reader-mark-item");
      const link = action(item, label(mark.page), () => {
        closeList();
        jump(mark.page, mark.rects[0]);
      });
      node(link, "span", "", mark.note || mark.quote || "区域高亮");
      action(item, "编辑", () => openEditor(mark));
    }
  }

  function paint(pageNumber) {
    const surface = pageSurface(pages.querySelector('.page[data-page-number="' + pageNumber + '"]'));
    if (!surface) return;
    surface.querySelectorAll(".pdf-reader-highlight").forEach(el => el.remove());
    for (const mark of marks) if (mark.page === pageNumber) {
      for (const rect of mark.rects) position(node(surface, "span", "pdf-reader-highlight"), rect);
    }
  }

  async function change(request) {
    const owner = current;
    if (!owner || writing) return;
    writing = true;
    save.disabled = remove.disabled = cancel.disabled = true;
    try {
      const next = await ctx.call("marks", { session, file: owner.file, ...request });
      if (owner !== current) return;
      marks = next.sort((a, b) => a.page - b.page || a.rects[0][1] - b.rects[0][1]);
      // Other pages are painted on PDF.js pagerendered, even in long books.
      for (const surface of pages.querySelectorAll(".page .canvasWrapper")) {
        paint(Number(surface.closest(".page").dataset.pageNumber));
      }
      showList();
      listButton.textContent = marks.length ? "批注 " + marks.length : "批注";
      closeEditor();
      if (request.action !== "list") {
        feedback.textContent = request.action === "delete" ? "已删除标注。" : "已保存到本机。";
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => { feedback.textContent = ""; }, 1600);
      }
    } catch {
      if (owner === current) (sheet.hidden ? notice : status).textContent = "无法读写标注，请重试。原 PDF 未改变。";
    } finally {
      if (owner === current) writing = save.disabled = remove.disabled = cancel.disabled = false;
    }
  }

  function selectText(value, range, page) {
    selected = undefined;
    const surface = pageSurface(page);
    if (value && range && surface) {
      const bounds = surface.getBoundingClientRect();
      const rects = Array.from(range.getClientRects(), r => relativeBox(bounds, r.left, r.top, r.right, r.bottom)).filter(Boolean);
      if (rects.length && rects.length <= 200) selected = { page: value.citation.page, quote: value.text, rects };
    }
    highlighter.disabled = !selected;
  }

  function toggle(enabled) {
    drag?.box.remove();
    drag = undefined;
    reader.classList.toggle("is-selecting", enabled);
    choose.textContent = enabled ? "取消框选" : "框选";
    choose.setAttribute("aria-pressed", String(enabled));
    if (enabled) {
      closeList();
      notice.textContent = "在一页内拖动框选，Esc 取消。";
      document.getSelection()?.removeAllRanges();
    } else notice.textContent = "";
  }
  pages.addEventListener("pointerdown", event => {
    if (!current || !reader.classList.contains("is-selecting") || event.button !== 0 || drag) return;
    const page = event.target.closest(".page");
    const surface = pageSurface(page);
    if (!surface?.querySelector("canvas")) return;
    event.preventDefault();
    event.stopPropagation();
    pages.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, surface, page: Number(page.dataset.pageNumber), x: event.clientX, y: event.clientY,
      box: node(surface, "span", "pdf-reader-box") };
  }, { capture: true, signal });
  function move(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const bounds = drag.surface.getBoundingClientRect();
    const box = relativeBox(bounds, drag.x, drag.y, event.clientX, event.clientY);
    if (box) position(drag.box, box);
    return box && (box[2] - box[0]) * bounds.width >= 5 && (box[3] - box[1]) * bounds.height >= 5 ? box : undefined;
  }
  pages.addEventListener("pointermove", move, { signal });
  pages.addEventListener("pointerup", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const rect = move(event), page = drag.page;
    toggle(false);
    if (rect) openEditor({ page, rects: [rect], quote: "" });
  }, { signal });
  pages.addEventListener("lostpointercapture", () => { if (drag) toggle(false); }, { signal });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !reader.getClientRects().length) return;
    if (preview && !writing) closeEditor();
    else if (reader.classList.contains("is-selecting")) toggle(false);
    else if (!drawer.hidden && reader.contains(event.target)) closeList();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });

  function reset() {
    clearTimeout(feedbackTimer);
    feedback.textContent = "";
    list.replaceChildren();
    current = selected = undefined;
    marks = [];
    closeEditor();
    closeList();
    toggle(false);
    writing = save.disabled = remove.disabled = cancel.disabled = false;
    choose.disabled = highlighter.disabled = listButton.disabled = true;
    listButton.textContent = "批注";
  }
  reset();
  return {
    reset, selectText, paint, showList,
    open(doc, file) {
      current = { doc, file };
      choose.disabled = listButton.disabled = false;
      void change({ action: "list" });
    },
  };
}
