# LearnHarness 0.8.0 个人版升级记录

交付版本为 `0.8.0-personal.1`，使用官方 `v0.8.0`（`0aecb368fd47d4ad679949664c581cff74f9cce2`）作为升级基线。个人版按 learn-windows V2.2 的 `d30fc8b0` 和现行个人版行为迁移。升级分支为 `upgrade/personal-v0.8.0`。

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
| 包标识与插件 | Windows 产品名为 LearnHarness Personal，独立应用 ID、安装目录、快捷方式、用户数据目录和更新缓存。桌面版本带 `personal.1`，插件兼容检查及 SDK 使用数值版本 `0.8.0`。保留原生目录、安装校验和插件生命周期。 |

合并提交 `9ec98f98` 保留了个人仓库已跟踪的汉化、代理、扫描 PDF、教学及测试历史。未提交的长 PDF 改动以 `39a5e6e7` 迁入。个人包标识和更新源在 `ea1ed168`。可用 `git diff v0.8.0..HEAD` 获取完整逐文件清单。14 个冲突覆盖活动栏、计划入口、Markdown、图谱插件栏、快捷键、密钥设置、社区插件、OAuth、ChatGPT 传输及其测试、Deepgram、绘图板、打包校验和会话压缩。

## Windows 并行验收与正式接续

1. 旧版在 `D:\LearnHarness`，原桌面数据在 `%APPDATA%\LearnHarness\data`。安装包为 Windows x64 NSIS 候选版，产品名为 LearnHarness Personal。首次安装后从开始菜单选择这个名称。0.8.0 启动公告和程序版本是独立信息，核对设置中的应用版本。
2. 验收旧数据时，先关闭 Personal，使用已核对的 **桌面数据副本**。把 Personal 用户目录中已有的 `%APPDATA%\LearnHarness Personal\data` 改名留档，再把桌面数据副本复制为新的 `data`。保持旧版的资料文件原地址，旧记录的绝对路径仍指向这些文件。此前本地 Web 版的数据目录单独保存，使用 Web 数据时也请使用自己的独立副本。
3. 启动 Personal，在「智能体」中核对提示词已启用，从旧会话复查地图和图片。模型账号在 Personal 中单独连接。确需带入自己的 API 密钥设置时，可在本机使用自己的 `auth.json` 备份并保持其私密性。
4. 确定正式接续后，先退出两版并备份最新的 0.7.0 数据，再按第 2 步导入。最后一次复制后在 Personal 中继续日常学习。旧数据和 0.8.0 新增学习记录分别保留。
5. 如需回退，退出 Personal 并重新打开旧 LearnHarness 快捷方式。它继续访问原桌面目录。若曾手动改动过旧数据，应先保留现状副本，再用已验证的桌面备份恢复。Personal 中新做的会话可以留在其独立目录，供后续核对和导出。

空白 Personal 安装如需启用 V2.2，可以在源码目录使用 Node 26 运行此命令。复制已有桌面数据时，17 个启用状态随 `settings.json` 和 `prompts` 一起带入。

```powershell
$env:LH_DATA_DIR = Join-Path $env:APPDATA 'LearnHarness Personal\data'
node scripts/learning-profile.mjs enable
node scripts/learning-profile.mjs status
```

## 构建与后续维护

Windows 构建沿用官方流程。使用 Node 26，在 Windows 上执行 `npm ci`、`npm run plugins:setup`、`npm run build`。随后运行 `node scripts/smoke-provider-runtime.mjs`、`node scripts/build-server.mjs`、`node scripts/smoke-server.mjs --electron`。最后执行 `npx electron-builder --win --x64 --publish never`。

安装包内的更新源为 `XYyyyy7219/learnharness`，缓存名为 `learnharness-personal-updater`。本地打包使用 `--publish never`。个人发布流程建立后，应先验证个人标签、Windows 下载元数据、增量更新和版本排序。上游多平台 Release 验证脚本固定使用原产品名，启用个人仓库的正式发布前需要适配。未来升级逐项检查自定义片段替换处、地图状态解释、交接重试、插件兼容版本、PDF 渲染与 Windows 安装包。社区插件适合未来承载追加指令、题型和复盘。

本次机器验证、备份内容和模型验收范围见交付目录的回归报告。完整软件源码与测试，使用同目录的源码压缩包或上述 Git 分支。
