# Learning Navigation V1.0 验收记录

> 本文保留 0.9.1 预览期记录。正式版重新验证的结果见 [0.9.2 发布说明](release-0.9.2.md)。

2026-12-18 · Windows x64 · 个人版 0.9.1 隔离预览构建。技术方案和兼容性见 [调查与设计](learning-navigation-v1.md)。

## 测试结论

在隔离目录运行了三批自动化测试，共 791 项，790 通过，1 失败。另行运行了打包服务、提供商离线初始化、真实 Electron 桌面导航和本地模拟教学流程。没有运行仓库全量测试。

| 范围 | 实际结果 |
|---|---|
| 导航、个人教学、Practice、计划、问题与提示、PDF、侧聊、任务、桌面资源和部分设置 | 559/559，含 9 个学习导航专项用例 |
| 笔记、会话证据、语音、压缩、授权、平台、插件管理 | 226/227 |
| 内置 PDF 阅读器 | 5/5 |
| 生产构建 | Next 16.4.6 编译和 TypeScript 通过。打包服务验证 171 个必需文件。离线提供商初始化 634 个模块。打包服务启动、扫描 PDF、压缩、默认插件和外部插件桥接冒烟通过 |
| 桌面应用 | Windows x64 解包版构建成功。实际启动、重开、页面刷新、目录编辑、原文跳转、计划切换、PDF 折叠通过。示例数据副本打开后有 4 节，旧计划可访问 |
| 静态检查 | 导航相关 TypeScript / TSX 定向 ESLint 零错误。ESLint 忽略了 mjs 文件，另对两个桌面脚本运行 node --check 通过 |

**未通过项** 为 tests/chatgpt-auth.test.ts 第 404 行。私有 JSON 读写后，目录权限位断言要求 0700，本机 Node 返回 0666（十进制 438，预期 448）。保留失败断言。仅凭该值不能确定 Windows 实际访问控制列表，未验证其他本机账号的访问权限。建议正式采用前增加独立的 Windows ACL 验收。本次未用真实账户登录。

## 按需求逐项核对

| 项 | 覆盖方式 | 实际观察或边界 |
|---|---|---|
| 1 自动目录 | 桌面 + 存储 + 模拟教学 | 合成消息有 9.1、9.2、10.1，生成 3 节，未讲的 9.3、10.2 无跳转。另在空白配置用本机模拟提供商实际跑探查与教学，核对「速度」目录 |
| 2 目录 | 桌面 | 9.1 命中 nine-t0，9.2 命中 interval-t0，核对目标进入视口和高亮类 |
| 3 计划 | 桌面 | 10.1 命中 ten-t0，尚未讲解的 later 无链接 |
| 4 跨章 | 桌面 + 单元 | 两章都用 intro，工具 ID 也重复。第十章新计划出现后，第九章仍可从原目录和旧计划访问 |
| 5 重建计划 | 存储单元 | 替换、重写、无效回执与重复 ID。原目录独立保留 |
| 6 重启 | 桌面 | 修改 9.1 标题，退出重开、刷新后再分别跳转第九章和第十章 |
| 7 长会话 | 桌面 + 单元 | 354 条原生消息。让首个锚点延迟 400 毫秒可用，仍能定位。现有客户端一次取完整历史，此用例模拟 DOM 锚点延迟，未测试后台分页 |
| 8 两种返回 | 桌面 | 连续跳转后分步返回，最终恢复 user:u346。「回到当前」命中 ten-t0，后面仍有 8 轮问答 |
| 9 只读 | 桌面 + 代码审查 | 浏览前后会话 JSON 逐字节相同。导航处理器不调用 Agent 或进度写入 |
| 10 无模型调用 | 桌面 + 代码审查 | 浏览期间监测到的 /api/chat 前缀和 completions 非 GET 请求为零。无模型账户参与导航验证 |
| 11 手工编辑 | 桌面 + 单元 | 桌面验证改名持久化。重排、归章、修复、合并、补建、编辑冲突和追加使用单元测试，未逐个做界面走查 |
| 12 旧会话 | 兼容性用例 | 无目录字段的合成会话可补建。模拟已有个人覆盖和插件数据重开，保留旧记录。未迁移用户真实 0.8.x 配置 |
| 13 缺失消息 | 单元 + 代码审查 | 删除、正文改变、重复 ID、失效事件不借用同名节点。可修复。未对每种异常做桌面走查 |
| 14 回归 | 定向测试 + 桌面 | 本机模拟提供商运行 Teaching、Practice 分级提示与考试等。阅读器用真实三页 PDF 打开第 2 页，保持适合宽度，折叠后正文高度由 651 增至 804 像素，再展开恢复。未测试截图中的 513 页教材 |
| 15 归档 | 桌面 + 单元 | 切换到第九章旧计划跳回旧文，会话内容不变，回到当前仍在第十章 |

未验证外部在线模型、所有社区插件组合、真实课程的全书规模性能、签名安装和自动升级。测试中的教师文字来自合成记录或本地模拟提供商。未写入正式数据，未覆盖安装版。

## 复现

在独立源码目录使用 Node 24 和 PowerShell。下面列出常规构建路径，输出到新的目录。运行时应保留整个 win-unpacked 文件夹。预览版专用标志启用隔离配置。不要把正式用户目录传给测试脚本。

```powershell
npm.cmd ci
npm.cmd run plugins:setup
npm.cmd run build
node scripts/smoke-provider-runtime.mjs
node scripts/build-server.mjs
node scripts/smoke-server.mjs
node node_modules/electron-builder/cli.js --win --x64 --dir --publish never --config.npmRebuild=false --config.extraMetadata.navigationPreview=true --config.directories.output=../Navigation-Rebuild
$exe = "../Navigation-Rebuild/win-unpacked/LearnHarness.exe"
node --import tsx scripts/smoke-navigation.mjs $exe ../Navigation-Check
node scripts/smoke-personal-prompts.mjs $exe ../Navigation-Check/prompts 0.9.1
```

本机实际使用 Node 24.21.0。由于外部资源获取受限，安装时跳过 Electron 下载，打包复用本机 Electron 44.9.3，并使用本地临时字体服务完成 Next 构建。上述常规路径需要依赖和字体可用。本次仅生成未签名的本地解包版。

三批定向测试使用独立数据目录，可在依赖就绪后执行。

```powershell
$env:LH_DATA_DIR=(Resolve-Path ..).Path+'\nav-test-data'
$env:NEXT_TELEMETRY_DISABLED=1
$env:NODE_ENV='test'
node --test-force-exit --import tsx --test --test-concurrency=4 tests/personal-learning.test.ts tests/practice-*.test.ts tests/pdf-*.test.ts tests/plan-*.test.ts* tests/question-tools.test.ts tests/prompt-overrides.test.ts tests/session-navigation.test.ts tests/render-plan-block.test.tsx tests/side-chat.test.ts tests/probe-done.test.ts tests/jobs.test.ts tests/desktop-payload.test.ts tests/stt-token-route.test.ts tests/dictation-picker.test.tsx tests/chatgpt-connection-ui.test.tsx tests/learning-navigation.test.ts tests/plugin-session-surfaces.test.tsx
node --test-force-exit --import tsx --test --test-concurrency=3 tests/notes-import*.test.ts* tests/session-evidence.test.ts tests/local-stt*.test.ts tests/compaction.test.ts tests/chatgpt-auth.test.ts tests/desktop-platform.test.ts tests/plugin-manager.test.ts
node --test plugins/pdf-reader/tests/reader.test.mjs
```

交付目录 verification 包含测试摘要和桌面原图。01 至 04 为目录、历史、当前与归档，05 和 06 为 PDF 展开与收起，07 至 09 为四节示例。
