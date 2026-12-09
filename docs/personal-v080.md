# LearnHarness 0.8.0 个人版升级记录

正式交付版本为 `0.8.0`，使用官方 `v0.8.0`（`0aecb368fd47d4ad679949664c581cff74f9cce2`）作为升级基线。个人版按 learn-windows V2.2 的 `d30fc8b0` 和现行个人版行为迁移。升级分支为 `upgrade/personal-v0.8.0`。

## 个人改动与版本冲突

| 范围 | 迁移和冲突处理 |
| --- | --- |
| 教学规则 | 保留 `profiles/personal-v1` 的 17 个覆盖片段、开关和原版恢复脚本。 `shared/05-learning-modes.md` 继续作为共同片段和工具准入条件。教材学习沿用预习、分层地图、推导阶段、测评与回顾。独立刷题沿用 H1–H4、局部批改、题源标识、独立求解后核对以及整卷提交前的披露约束。 |
| 教学交接 | 采用 0.8.0 的 `probe_done` 成功终止和丢失交接恢复。正常与恢复路径调用同一个个人版交接指令生成器，使用相同的确定性 ID。订阅后台授权仍由官方逻辑控制。 |
| 地图和历史 | 保留 `lesson_position`、原生 Mermaid 输入、地图状态投影以及旧测验节点兼容路径。保留 `read_learning_history` 回读压缩前的可见作答、地图位置、模考原卷，以及多图的文字占位。A/B/C 证据保存在会话中。 |
| 上下文和图片 | 采用官方新版对多模态消息的安全序列化，保留个人版对工具输出图片的占位、覆盖提示词长度估算及 A/B/C、待测、提示上限和模考状态的摘要要求。ChatGPT 保留新版图片预算与空截断重试。 |
| Windows 和中文 | 合并既有简体中文及内置插件文案，保留新版地图面板开关、图谱插件栏偏移、受限模式、社区目录、绘图板撤销/清空后的焦点恢复。Deepgram 的 401/403 提供中文版可操作指引。界面新增区域仍有部分英文。 |
| 连接和依赖 | 保留 Windows 系统 HTTP(S) 代理及个人 OAuth 错误分类，同时保留 0.8.0 的模型目录瞬态重试。Pi 1.7.0 已包含 Sol 和 Astra，移除原先给 Pi 1.5.2 用的目录回填脚本。官方的顶层 Shiki 依赖和构建校验接替旧 Windows 补拷逻辑。 |
| PDF | 保留扫描文件解码器、40 页以上只取页数、按页提取、逐页清理及后台恢复时模型目录刷新，同时保留新版渲染尺寸上限。PDF 补丁作为独立提交。 |
| 包标识与插件 | Windows 使用产品名 LearnHarness 和标准应用 ID，可接续 `0.7.0` 的安装位置与数据目录。插件兼容检查及 SDK 使用版本 `0.8.0`。保留原生目录、安装校验和插件生命周期。 |

合并提交 `9ec98f98` 保留了个人仓库已跟踪的汉化、代理、扫描 PDF、教学及测试历史。未提交的长 PDF 改动以 `39a5e6e7` 迁入。候选版的独立包标识和更新源记录在 `ea1ed168`。正式版恢复产品名和应用 ID，更新源继续使用个人仓库。可用 `git diff v0.8.0..HEAD` 获取完整逐文件清单。14 个冲突覆盖活动栏、计划入口、Markdown、图谱插件栏、快捷键、密钥设置、社区插件、OAuth、ChatGPT 传输及其测试、Deepgram、绘图板、打包校验和会话压缩。

## Windows 安装和数据

安装包更新 Windows x64 的 LearnHarness。升级前退出程序并备份整个 `%APPDATA%\LearnHarness`。原目录中的学习记录、图谱、素材、提示词和配置会继续由新版本读取。保持外部资料文件的原地址。

曾使用独立候选版 `0.8.0-personal.1` 的用户应以实际使用的 `%APPDATA%\LearnHarness Personal` 为最新数据来源。先分别备份两个用户目录，再把候选版的完整配置和学习档案放到正式版目录。目录为联接时，备份其实际目标中的文件。确认最近的会话和提示词都能读取后，再卸载候选版。

全新安装可从源代码目录使用 Node 26 启用 V2.2。迁入已有数据时，17 个覆盖片段随 `settings.json` 和 `prompts` 一起保留。

```powershell
$env:LH_DATA_DIR = Join-Path $env:APPDATA 'LearnHarness\data'
node scripts/learning-profile.mjs enable
node scripts/learning-profile.mjs status
```

回退前备份正式版新增的数据，然后退出程序并恢复对应版本的安装包和已核对的完整数据副本。

## 构建与后续维护

Windows 构建沿用官方流程。使用 Node 26，在 Windows 上执行 `npm ci`、`npm run plugins:setup`、`npm run build`。随后运行 `node scripts/smoke-provider-runtime.mjs`、`node scripts/build-server.mjs`、`node scripts/smoke-server.mjs --electron`。最后执行 `npx electron-builder --win --x64 --publish never`。

安装包内的更新源为 `XYyyyy7219/learnharness`，缓存名为 `learnharness-updater`。Windows 单平台发布使用与版本一致的标签 `0.8.0`。本地打包使用 `--publish never`，发行时上传安装程序、同次构建的 blockmap 和 `latest.yml`。后续发布应校验更新清单中的文件名、大小、SHA-512 和版本号。未来升级逐项检查自定义片段替换处、地图状态解释、交接重试、插件兼容版本、PDF 渲染与 Windows 安装包。社区插件适合未来承载追加指令、题型和复盘。

本次机器验证、备份内容和模型验收范围见交付目录的回归报告。完整软件源码与测试，使用同目录的源码压缩包或上述 Git 分支。
