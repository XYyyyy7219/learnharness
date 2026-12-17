import type { PluginUi, PluginSurfaceTarget, PluginSurfaceProps, PluginSidePanelProps, PluginWidgetHandle, PluginConfidenceValue, PluginFrontendContext, PluginSidePanelRegistration } from "learnharness-plugin-api";
import { Scope, button, element, example, family, note, readout, row } from "./dom.ts";

/** Shared ordinary overlays, always using the real host stack and keyboard policy. */
export function mountOverlayExamples(ui: PluginUi, body: HTMLElement, life: Scope, kind: "menus" | "dialogs"): void {
  let selection: string | null = null;
  let lastCallback = "none";
  let opens = 0;
  const show = readout(body, kind);
  const render = () => show({ selection, opens, lastCallback });
  if (kind === "menus") {
    note(body, "展示启用项、禁用项、本地选择和首选展开方向。定位、关闭、Esc 与焦点恢复由宿主处理。");
    const actions = row(body);
    for (const preferredSide of ["down", "up"] as const) {
      const anchor = example(actions, `menu-${preferredSide}`);
      life.widget(ui.mountButton(anchor, { label: `打开菜单（${preferredSide}）`, variant: "outline", onClick() {
        if (life.signal.aborted) return;
        opens++; lastCallback = `openMenu (${preferredSide})`; render();
        life.widget(ui.openMenu(anchor.querySelector("button") ?? anchor, {
          label: `示例菜单（${preferredSide}）`, preferredSide,
          items: [
            { key: "first", label: "选择第一个示例", onSelect() { selection = "first"; lastCallback = "first.onSelect"; render(); } },
            { key: "disabled", label: "禁用示例", disabled: true, onSelect() { throw new Error("Disabled menu item must not run"); } },
            { key: "second", label: "选择第二个示例", onSelect() { selection = "second"; lastCallback = "second.onSelect"; render(); } },
          ],
          onClose() { if (!life.signal.aborted) { lastCallback = "menu.onClose"; render(); } },
        }, { signal: life.signal }));
      } }, { signal: life.signal }));
    }
  } else {
    note(body, "展示普通、可长滚动和嵌套的宿主对话框。被覆盖的父对话框会保留本地文本与滚动位置。");
    const actions = row(body);
    for (const mode of ["ordinary", "long", "nested"] as const) {
      button(ui, actions, life, `dialog-${mode}`, { label: mode === "long" ? "打开长滚动对话框" : `打开 ${mode} 对话框`, variant: "outline", onClick() {
        opens++; lastCallback = `openDialog (${mode})`; render();
        openDialog(ui, life, mode, () => { if (!life.signal.aborted) { lastCallback = `${mode}.onClose`; render(); } });
      } });
    }
  }
  render();
}

function openDialog(ui: PluginUi, owner: Scope, mode: "ordinary" | "long" | "nested", onClose: () => void): void {
  owner.widget(ui.openDialog({
    title: mode === "long" ? "长滚动示例" : mode === "nested" ? "父对话框示例" : "普通对话框示例",
    content(container, signal) {
      const life = new Scope(signal);
      if (signal.aborted) return life.dispose;
      const root = element("div", undefined, "ui-showcase ui-showcase-overlay");
      root.dataset.showcase = `dialog-${mode}`;
      container.append(root); life.own(() => root.remove());
      note(root, "这些内容由插件提供，显示在实际的宿主对话框中。点击 × 或按 Esc 关闭。");
      retainedField(ui, root, life, `dialog-${mode}`);
      if (mode === "ordinary") {
        let checked = false;
        const show = readout(root, "dialog-standalone-control");
        const control = life.widget(ui.mountToggle(example(root, "dialog-toggle", "Standalone dialog switch"), {
          label: "Standalone dialog switch", checked, onChange(value) { checked = value; control.update({ checked }); show({ checked }); },
        }, { signal: life.signal }));
        show({ checked });
        knowledgeExample(ui, root, life, "dialog-ordinary-knowledge");
      }
      if (mode === "long") {
        for (let index = 1; index <= 32; index++) {
          note(root, `第 ${index} 段。静态内容让对话框可以滚动。打开子对话框时，当前滚动位置会保留。`);
        }
      }
      if (mode !== "ordinary") {
        button(ui, root, life, `dialog-${mode}-child`, { label: "打开子对话框", onClick() { openDialog(ui, life, "ordinary", () => {}); } });
      }
      return life.dispose;
    },
    onClose,
  }, { signal: owner.signal }));
}

function retainedField(ui: PluginUi, root: HTMLElement, life: Scope, id: string,
  description = "打开子对话框前可编辑此字段。关闭子对话框后，字段内容会保留。"): void {
  let value = "Retained local text";
  let lastCallback = "none";
  const show = readout(root, id);
  const schema = () => ({ rows: [{ key: "retained", type: "text" as const, label: "保留的文本", description, value,
    onChange(next: string) { if (!life.signal.aborted) { value = next; lastCallback = "retained.onChange"; field.update(schema()); render(); } },
  }] });
  const field = life.widget(ui.mountSettingsRows(example(root, `${id}-retained-field`), schema(), { signal: life.signal }));
  function render() { show({ value, lastCallback }); }
  render();
}

function knowledgeExample(ui: PluginUi, root: HTMLElement, life: Scope, id: string): void {
  note(root, "选择仅用于本演示。宿主选择器中的来源管理操作会作用于真实来源。");
  let value: readonly string[] = [];
  const show = readout(root, id);
  const picker = life.widget(ui.mountKnowledgePicker(example(root, `${id}-picker`, "知识选择"), {
    value, onChange(next) {
      if (life.signal.aborted) return;
      value = [...next]; picker.update({ value }); show({ value });
    },
  }, { signal: life.signal }));
  show({ value });
}

function panelControls(ui: PluginUi, root: HTMLElement, life: Scope): void {
  note(root, "These standalone widgets keep Space and arrow keys local. Tab stays within the active companion's same-document controls. Ctrl+Tab switches companion tabs when delivered to the app; in a browser, click a tab or use Left/Right/Home/End on the focused tab instead. All choices are local examples.");
  const options = { signal: life.signal };
  let checked = false, selected: readonly string[] = ["a"], confidence: PluginConfidenceValue = 50;
  const show = readout(root, "panel-controls");
  const toggle = life.widget(ui.mountToggle(example(root, "panel-toggle"), { label: "Reader switch", checked, onChange(value) { checked = value; render(); } }, options));
  const choices = life.widget(ui.mountOptionList(example(root, "panel-options", "Reader choices"), {
    label: "Reader choices", mode: "single", options: [{ key: "a", letter: "A", label: "First" }, { key: "b", letter: "B", label: "Second" }], selected,
    onChange(value) { selected = value; render(); },
  }, options));
  const picker = life.widget(ui.mountConfidencePicker(example(root, "panel-confidence"), { label: "Reader confidence", value: confidence, onChange(value) { confidence = value; render(); } }, options));
  button(ui, root, life, "panel-focus", { label: "Focus reader choices", variant: "outline", onClick() { choices.focus(); } });
  function render() { toggle.update({ checked }); choices.update({ selected }); picker.update({ value: confidence }); show({ checked, selected, confidence }); }
  render();
}

export type ShowcasePanels = Record<"reader" | "notes", Pick<PluginSidePanelRegistration, "open">>;

/** Register stable identities during activation; the host owns their lifetime.
 * Do not explicitly unregister on page departure: that would forget openings. */
export function registerPanelDemos(ctx: PluginFrontendContext): ShowcasePanels {
  const ui = ctx.ui;
  const register = (id: keyof ShowcasePanels, title: string) => ctx.registerSidePanel({
    id, title,
    mount(container, { signal }) { return mountPanelDemo(ui, container, signal, title, false); },
  });
  return { reader: register("reader", "Showcase reader"), notes: register("notes", "Showcase notes") };
}

/** One ad hoc example for content that should disappear when this page is left. */
export function openTemporaryPanelDemo(ui: PluginUi, signal: AbortSignal): PluginWidgetHandle<PluginSidePanelProps> {
  const title = "Showcase temporary panel";
  return ui.openSidePanel({
    title,
    content(container, mountSignal) { return mountPanelDemo(ui, container, mountSignal, title, true); },
  }, { signal });
}

function mountPanelDemo(ui: PluginUi, container: HTMLElement, signal: AbortSignal, title: string, temporary: boolean): () => void {
  const life = new Scope(signal);
  if (life.signal.aborted) return life.dispose;
  const root = element("div", undefined, "ui-showcase ui-showcase-overlay");
  root.dataset.showcase = "right-panel";
  container.append(root); life.own(() => root.remove());
  root.append(element("h2", title));
  note(root, temporary
    ? "This temporary tab and its draft disappear when you leave the page."
    : "This tab can reopen when you return, but its draft is not saved. Close the tab with X to forget it.");
  retainedField(ui, root, life, "panel-draft", "Resize, hide the pane or switch tabs without losing this draft during the visit.");
  family(ui, root, life, "panel-controls", "Panel controls", (body, scope) => panelControls(ui, body, scope));
  family(ui, root, life, "menus", "Panel menus", (body, scope) => mountOverlayExamples(ui, body, scope, "menus"));
  knowledgeExample(ui, root, life, "panel-knowledge");
  return life.dispose;
}

/** The target is passed through unchanged from the native action context. */
export function openSurfaceDemo(ui: PluginUi, target: PluginSurfaceTarget, signal: AbortSignal, onClose?: () => void): PluginWidgetHandle<PluginSurfaceProps> {
  return openDemo(ui, signal, target, onClose);
}

/** Direct opening captures the current page body through the public host API. */
export function openPageSurfaceDemo(ui: PluginUi, signal: AbortSignal, onClose: () => void): PluginWidgetHandle<PluginSurfaceProps> {
  return openDemo(ui, signal, undefined, onClose);
}

function openDemo(ui: PluginUi, signal: AbortSignal, target?: PluginSurfaceTarget, onClose?: () => void): PluginWidgetHandle<PluginSurfaceProps> {
  const open = (surface: PluginSurfaceProps, lifetime: AbortSignal) => target === undefined
    ? ui.openSurface(surface, { signal: lifetime })
    : ui.openSurface(target, surface, { signal: lifetime });
  let handle: PluginWidgetHandle<PluginSurfaceProps> | undefined;
  handle = open({
    title: "UI Showcase surface",
    content(container, contentSignal) {
      const scope = new Scope(contentSignal);
      if (contentSignal.aborted) return scope.dispose;
      const root = element("div", undefined, "ui-showcase ui-showcase-surface");
      root.dataset.showcase = "surface";
      container.append(root); scope.own(() => root.remove());
      family(ui, root, scope, "surfaces", "面板示例", (body, life) => {
        note(body, "此非模态面板覆盖页面主体，保留顶栏或浮动的侧栏控件。侧栏与全局对话框仍可使用。标题由插件提供，宿主提供浮动的关闭按钮及无障碍名称。嵌套面板打开时会保留本地文本。重置可清除本地示例状态并恢复暗化背景。");
        retainedField(ui, body, life, "surface-parent");
        knowledgeExample(ui, body, life, "surface-knowledge");
        let opened = 0; let closed = 0; let lastCallback = "none";
        let background: NonNullable<PluginSurfaceProps["background"]> = "dimmed";
        handle?.update({ background });
        const show = readout(body, "surfaces");
        const render = () => show({ background, nestedOpened: opened, nestedClosed: closed, lastCallback });
        const backgrounds = row(body);
        for (const preset of ["dimmed", "opaque"] as const) {
          button(ui, backgrounds, life, `surface-background-${preset}`, { label: `${preset === "dimmed" ? "Dimmed" : "Opaque"}背景`, variant: "outline", onClick() {
            if (life.signal.aborted) return;
            background = preset; handle?.update({ background }); lastCallback = `surface.update (${preset})`; render();
          } });
        }
        button(ui, body, life, "surface-nested", { label: "打开嵌套面板", onClick() {
          if (life.signal.aborted) return;
          opened++; lastCallback = target === undefined ? "openSurface (current page body)" : "openSurface (same opaque native target)"; render();
          life.widget(open({
            title: "嵌套的界面展示面板",
            content(childContainer, childSignal) {
              const child = new Scope(childSignal);
              if (childSignal.aborted) return child.dispose;
              const content = element("div", undefined, "ui-showcase ui-showcase-surface");
              content.dataset.showcase = "surface-nested";
              childContainer.append(content); child.own(() => content.remove());
              note(content, "父面板保留在下方。点击 × 或按 Esc 关闭本面板，即可查看父面板保留的文本。下方的菜单和对话框会在本面板上方打开。");
              retainedField(ui, content, child, "surface-child");
              family(ui, content, child, "menus", "在面板上方打开菜单", (area, lifetime) => mountOverlayExamples(ui, area, lifetime, "menus"));
              family(ui, content, child, "dialogs", "在面板上方打开对话框", (area, lifetime) => mountOverlayExamples(ui, area, lifetime, "dialogs"));
              return child.dispose;
            },
            onClose() { if (!life.signal.aborted) { closed++; lastCallback = "nested surface.onClose"; render(); } },
          }, life.signal));
        } });
        family(ui, body, life, "menus", "在面板上方打开菜单", (area, lifetime) => mountOverlayExamples(ui, area, lifetime, "menus"));
        family(ui, body, life, "dialogs", "在面板上方打开对话框", (area, lifetime) => mountOverlayExamples(ui, area, lifetime, "dialogs"));
        render();
      });
      return scope.dispose;
    },
    onClose,
  }, signal);
  return handle;
}
