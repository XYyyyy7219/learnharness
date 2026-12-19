import { mountReader } from "./assets/reader.js";
import { citationLabel, exportExcerpt, parseCitation } from "./assets/citations.js";

export function activate(ctx) {
  const openPanels = new WeakMap();
  const controllers = new Map();
  const pendingExcerpts = new Map();
  // Keep only the last authorized File per recent session. No native
  // paths, file bytes, render workers or permissions are persisted here.
  const recentFiles = new Map();
  let queuedCitation;
  let width = 0.55;
  let widthEdited = false;
  void ctx.call("preferences").then(value => {
    if (!widthEdited && typeof value?.width === "number") width = value.width;
  }).catch(() => {});

  const submitAvailable = typeof ctx.registerSubmissionInterceptor === "function";
  if (submitAvailable) ctx.cleanup(ctx.registerSubmissionInterceptor({
    id: "pdf-excerpt",
    hasPendingInput: target => target.type === "text" && pendingExcerpts.has(target.sessionId),
    intercept(input, target) {
      const excerpt = pendingExcerpts.get(target.sessionId);
      if (!excerpt || input.type !== "text" || target.type !== "text") return;
      target.onAccepted(() => {
        if (pendingExcerpts.get(target.sessionId) === excerpt) {
          pendingExcerpts.delete(target.sessionId);
          excerpt.accepted();
          ctx.refreshSubmissions();
        }
      });
      return { ...input, content: { ...input.content, text: [input.content.text, excerpt.text].filter(Boolean).join("\n\n") } };
    },
  }));
  ctx.cleanup(() => { controllers.clear(); pendingExcerpts.clear(); recentFiles.clear(); queuedCitation = undefined; });

  if (typeof ctx.registerCodeBlock === "function") ctx.cleanup(ctx.registerCodeBlock({
    language: "pdf-reader-cite",
    mount(root, block) {
      if (block.incomplete) { root.textContent = "正在接收教材引用…"; return; }
      const citation = parseCitation(block.source);
      if (!citation) { root.textContent = "教材引用缺少有效文件标识或物理页码。"; return; }
      const route = ctx.app.pathname();
      const info = document.createElement("span");
      info.setAttribute("role", "status");
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "pdf-reader-reference";
      jump.textContent = (citation.name ? citation.name + " · " : "") + citationLabel(citation);
      jump.addEventListener("click", () => {
        if (ctx.app.pathname() !== route || !route.startsWith("/chat/")) return;
        queuedCitation = { route, citation };
        const active = controllers.get(route);
        if (active) {
          active.open();
          active.reader.jump(citation);
        } else {
          info.textContent = "请点击会话顶部的「PDF 阅读器」完成跳转。";
        }
      }, { signal: block.signal });
      root.append(jump, info);
    },
  }));

  ctx.cleanup(ctx.registerAction({
    id: "open-reader",
    name: "PDF 阅读器",
    run(context) {
      if (context.surface !== "session") return;
      const ui = ctx.ui;
      const open = ui.openSessionSidePanel;
      if (typeof open !== "function") {
        ui.openDialog({
          title: "PDF 阅读器需要会话侧栏",
          content(root) {
            const message = document.createElement("p");
            message.textContent = "当前宿主需要支持 Session Side Panel API。";
            root.append(message);
          },
        }, { signal: ctx.signal });
        return;
      }
      const target = context.surfaceTarget;
      const existing = openPanels.get(target);
      if (existing) { existing.update({ collapsed: false }); return; }
      const route = ctx.app.pathname();
      const panel = open(target, {
        title: "PDF 阅读器",
        width,
        onWidthChange(value) {
          width = value;
          widthEdited = true;
          return ctx.call("setWidth", { width: value });
        },
        content(root, signal) {
          const session = context.sessionId;
          const clearExcerpt = () => {
            if (pendingExcerpts.delete(session)) ctx.refreshSubmissions();
          };
          const reader = mountReader(root, session, ctx, signal, submitAvailable ? {
            stage(citation, text, requestFormat, accepted) {
              pendingExcerpts.set(session, { text: exportExcerpt(citation, text, requestFormat), accepted });
              ctx.refreshSubmissions();
            },
            cancel: clearExcerpt,
          } : null, citation => {
            if (queuedCitation?.route === route && queuedCitation.citation === citation) queuedCitation = undefined;
          }, {
            teaching: context.kind === "teaching",
            last: recentFiles.get(session),
            remember(tab) {
              recentFiles.delete(session);
              if (tab && !ctx.signal.aborted) recentFiles.set(session, { file: tab.file, position: tab.position, key: tab.key });
              if (recentFiles.size > 3) recentFiles.delete(recentFiles.keys().next().value);
            },
          });
          const entry = { reader, open: () => openPanels.get(target)?.update({ collapsed: false }) };
          controllers.set(route, entry);
          if (queuedCitation?.route === route) {
            reader.jump(queuedCitation.citation);
          }
          return () => {
            if (controllers.get(route) === entry) controllers.delete(route);
            openPanels.delete(target);
            clearExcerpt();
            reader.dispose();
          };
        },
      }, { signal: ctx.signal });
      openPanels.set(target, panel);
    },
  }));
  ctx.cleanup(ctx.placeAction({
    id: "reader-top-bar", actionId: "open-reader", location: "top-bar",
    sessions: ["teaching", "practice"],
  }));
}
