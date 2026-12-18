# LearnHarness 会话切换性能迭代

2026-12-18，Windows x64，基于个人版 0.9.2 和本地提交 `29f7c9b`。本次单独构建可并行运行的预览版，版本号保持不变。

## 实测变化

在同一台电脑，使用相同三份备份副本、相同窗口尺寸和点击顺序。两版各测 18 次。每个会话的第一次侧栏切入单列，后五次取中位数，单位为毫秒。

| 会话 | 首次切入，原版 → 预览 | 切回中位数，原版 → 预览 | 切回耗时下降 |
| --- | ---: | ---: | ---: |
| 163 条消息 | 777 → 389 | 567 → 238 | 58% |
| 力学，95 条消息 | 1534 → 198 | 1217 → 130 | 89% |
| 29 条消息 | 352 → 85 | 217 → 83 | 62% |

计时从侧栏点击到目标会话标题可见后的下一帧，包含客户端路由、会话构建和首屏渲染。它不衡量应用冷启动或整段历史排版全部结束。两版均开启 Chromium CPU 采样。预先打开第三个会话，再按 1、2、3、2、1、3 重复三轮，每次到达后停 1.2 秒。交付的 switch-times.csv 中 baseline18 和 result 对应该对照组，normal 是另一次关闭 CPU 采样的预览版测试。预览版检测到侧栏切换状态的时间为 1 至 9 毫秒。三份聊天副本逐字节保持原样，监测到的聊天写请求为零。只导出测量数据，交付目录不含真实学习记录、凭据或真实课程截图。

## 定位和设计

- 每次切换，`app/chat/[id]/page.tsx` 读取记录，按 chatId 挂载教学页。此前已用 CSS 略过远处布局，但 React 依然会先解析所有 Markdown，生成公式树和图表，并处理折叠的 PDF 摘要。力学会话初始约 5.3 万个正文后代元素，预览版首次切入后约 2600 个。旧版仅把该副本的重型历史正文替换为普通文本，耗时已能降到约 210 毫秒。
- `components/chat.tsx` 和 `transcript-window.tsx` 保留原始会话、消息和片段标识。当前轮和流式内容立即显示。旧讲解保留原位入口，距滚动视口约 700 像素时加载，同一原始消息的多个文本片段一起显示。进入过的讲解在本次打开期间保留，以支持选取、引用和图表操作。缺少观察器时退回完整渲染。
- 最近三个会话只复用排版数据。每个会话最多缓存 1024 个片段高度和 512 项公式，公式另受 12000 个元素的总量限制。`transcript-math.ts` 按 TeX 原文和显示方式缓存 KaTeX 结果，流式内容走原有解析流程。缓存不会保留聊天控制器、DOM、模型连接或隐藏插件。每次进入仍从服务端获取会话状态，继续使用现有的后台生成接管逻辑。
- `components/artifacts/` 中成功的 PDF 和研究摘要在首次展开时排版。未改 PDF 阅读器插件或工具栏折叠逻辑。`sidebar.tsx` 提供切换中的即时反馈。`session-find.tsx` 在查找时补全历史，`session-navigation.tsx` 和 `citation-source.ts` 优先加载明确要求的片段。
- `reading-position.ts` 和 `learning-directory.tsx` 共用阅读位置采集逻辑。以会话 ID、片段标识和相对视口顶部的有符号偏移量恢复位置。停在底部时跟随最新回复。显式消息链接优先，用户开始操作时停止位置校正。学习目录、历史计划、理解度和教学状态仍由原机制管理。

## 持久化与回退

`electron/reading-position-codec.cjs`、`electron/ui-preferences.cjs` 和 `components/ui-preferences.ts` 复用桌面可信窗口、键名白名单和原子写入。桌面用户目录下新增独立的 `reading-positions.json`，最多记录 256 个会话的阅读位置。正文、模型配置和原有面板文件不进该文件。客户端停滚约 240 毫秒后保存，并在离开时尝试保存。浏览器版使用同源本地存储。桌面端可跨端口恢复。

无需迁移聊天文件。找不到原片段时保留正常会话打开行为，配置损坏或禁止写入时使用内存。旧版可直接忽略新文件。桌面部署需同时包含 Electron 外壳与服务端界面文件，仅替换界面无法保证重启后恢复。

## 验证记录

- 579 项定向测试通过，0 失败，0 跳过。初跑发现部分旧用例仍按英文标签查找，已对齐个人版中文界面。沙箱中 5 个打包测试无法创建临时目录链接，改用独立测试数据目录在沙箱外完整重跑通过。
- TypeScript 检查、项目配置覆盖的变更文件 ESLint、Next 生产构建、离线提供商自检、服务端打包自检、Electron 解包版构建均通过。构建复用本机字体与 Electron 44.9.3。产物为本地未签名测试版。
- `scripts/smoke-navigation.mjs` 在真实 Electron 窗口使用 354 条合成消息。查找远处公式，切去第二课，展开摘要，切回，再快速连切。长回答顶部相对视口从负 480 像素到负 481 像素。完全退出重开前后均为负 480 像素。显式链接、跨章复用节点 ID、当前和归档计划、连续返回、目录编辑、PDF 页码及收放工具栏均通过。
- `scripts/smoke-personal-prompts.mjs` 使用本地模拟服务，教学回复暂缓期间切到练习，再回到教学。模拟老师只收到一次该请求，最终只保存一条对应答复。另测 V2.2、理解检查、模拟考试、练习、已有配置重开。本次未使用真实模型。
- 三个示例会话的独立副本也已完成桌面切换测试。未对整个仓库全量测试，未测数小时连续运行、多个窗口同时修改阅读位置或真实模型服务。两份长会话切回仍高于 100 毫秒目标。极长单条消息、首次全文查找和大幅改变窗口宽度仍可能产生等待或偏移。下一步宜分别测量原始记录传输和当前轮解析，优先处理实测最慢的步骤。

## 本地复测

从仓库根目录使用 PowerShell，以下示例指向已构建的独立预览版。测试脚本自动生成新的测试档案。

```powershell
$exe = (Resolve-Path "../LearnHarness-Switch-Lab/win-unpacked/LearnHarness.exe").Path
$env:LH_UPDATE_FEED = "http://127.0.0.1:1/"
node --import tsx scripts/smoke-navigation.mjs $exe ../switch-qa/navigation
node scripts/smoke-personal-prompts.mjs $exe ../switch-qa/personal 0.9.2
$env:NODE_ENV = "test"
$env:LH_DATA_DIR = (Resolve-Path ../switch-qa).Path + "\tests"
node --import tsx --test --test-force-exit --test-concurrency=3 tests/session-switch.test.tsx tests/citation-source.test.ts tests/selection-text.test.ts tests/background-turn-limits.test.ts tests/session-core.test.ts tests/session-find.test.tsx tests/desktop-ui-preferences.test.ts tests/right-panel-layout.test.ts tests/chat-dev-render.test.tsx tests/chat-input-performance.test.tsx tests/chat-markdown-streaming.test.tsx tests/render-streaming-math.test.tsx tests/host-markdown-math.test.tsx tests/transcript-*.test.ts tests/personal-learning.test.ts tests/desktop-payload.test.ts tests/practice-flow.test.ts tests/practice-agents.test.ts tests/probe-done.test.ts tests/turn-liveness.test.ts tests/turn-recovery.test.ts tests/practice-record.test.ts tests/render-practice-surface.test.tsx tests/plan-*.test.ts* tests/learning-navigation.test.ts tests/plugin-session-surfaces.test.tsx tests/content-view-interaction.test.tsx tests/render-plan-block.test.tsx tests/render-md-blocks.test.tsx tests/session-navigation.test.ts plugins/pdf-reader/tests/reader.test.mjs
```
