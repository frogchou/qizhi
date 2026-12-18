# 栖知 Qizhi

[中文](README.md) · [English](README_EN.md) · [下载安装包](https://github.com/frogchou/qizhi/releases/latest) · [部署中台](https://github.com/frogchou/qizhi_mg#readme) · [部署装配助手](https://github.com/frogchou/qizhi_agentsmaker#readme)

栖知是 Windows 和 macOS 上的本地优先工作台。它把近期文件、知识库和 AI 工单放到同一个工作流程里。你可以先在电脑上找到今天改过的资料，挑选几份加入资料筐，再交给本机 Codex 或团队的智能工厂处理，在桌面端查看依据、提出修改并领取成果。

| 想做什么 | 需要准备什么 | 从哪里开始 |
| --- | --- | --- |
| 整理近期文件、体验工厂流程 | 一台支持的电脑 | [安装与首次使用](#安装与首次使用) |
| 给团队下真实工单 | 管理员提供的中台根地址和个人 Token | [智能工厂](#智能工厂) |
| 用 Skill 和样例制作智能体 | 独立装配服务地址及专用密钥 | [智能体装配](#智能体装配) |
| 使用主分支最新功能、自己打包 | Node.js、pnpm、Rust 和系统构建工具 | [从源码运行和打包](#从源码运行和打包) |

**版本选择**　[0.1.52](docs/releases/v0.1.52.md) 支持在 Codex 回复中查看 Markdown 表格，修复 Windows 生成文件打开与定位问题，并支持装配资料分块上传。请在 [Releases](https://github.com/frogchou/qizhi/releases) 查看各版安装包和更新说明。自行构建时，源码版本号见 [Tauri 配置](apps/desktop/src-tauri/tauri.conf.json)。

## 安装与首次使用

1. 在[最新发布页](https://github.com/frogchou/qizhi/releases/latest)展开 **Assets**，按下表选择安装包。直接安装无需 Node.js 或 Rust。
2. 打开「设置 → 扫描与隐私」，在允许扫描的范围内点「添加文件夹」，选一个测试目录，核对文件类型和排除目录，点「保存扫描范围」。
3. 在该目录新建或修改一份允许类型的文档，例如 `周报.md`。等首次索引完成，打开「今日」，按文件名找出文档并打开。再到「设置 → 智能工厂」选择「演示模式」，点「保存工厂设置」，即可浏览模拟工单。演示数据留在本机。
4. 如需真实处理，按下文连接中台或选配知识库、模型服务。基础文件浏览可以独立使用。

| 系统 | 下载文件 | 安装和检查 |
| --- | --- | --- |
| Windows 10/11 x64 | `*_x64-setup.exe` | 运行安装器并确认 UAC，按计算机安装。安装器注册内置 NTFS 索引服务。空白页时检查 WebView2 Runtime，文件缺失时查看「扫描与隐私 → 本地 NTFS 索引器」。 |
| macOS 15 及以上，Apple 芯片 | `*_aarch64.dmg` | 打开磁盘映像，将「栖知」拖入「应用程序」。首次启动按系统提示允许访问工作文件夹。临时签名的构建可能提示无法验证开发者，请先核对发布来源。 |

### 日常工作

- **今日和过去**　「过去」汇总今天之前的五个完整自然日，显示每份文件在该区间最后一次修改的时间。Windows 优先显示本地记录，后台继续同步 NTFS 索引。勾选文件或展开目录时暂存更新，避免列表跳动。支持的设备还可用「快速查找」搜文件名或路径。[文件工作台](apps/desktop/src/features/today/README.md)
- **资料筐**　收集本地文件、知识库原件或片段，在工单、补充资料或 Codex 会话中选择要发送的快照。移出资料筐不会撤回已提交的副本。[资料流转](apps/desktop/src/features/materials/README.md)
- **知识库和总结**　在「设置 → 连接服务」配置 RAGFlow 后可检索、问答并查看引用。配置 OpenAI 兼容模型后可生成 Markdown 工作总结，按需启用 JEV 价值评估。桌面端直连的知识库与中台给 Token 授权的知识库分别配置。[知识库](apps/desktop/src/features/knowledge/README.md) · [设置](apps/desktop/src/features/settings/README.md)
- **Codex 工作**　在本机安装并登录 [Codex CLI](https://developers.openai.com/codex/cli/)，用项目和会话处理选定资料，可将生成物上传回知识库。检测到本机程序后，左侧会显示「Codex 工作」。安装后可在「设置 → Codex 工作」中点击「重新检测」。只使用团队工单时，规划与执行所需的运行时由中台管理员准备。[本机工作方式](apps/desktop/src/features/codex/README.md)

## 智能工厂

![栖知智能工厂总览](docs/images/smart-factory-overview.png)

### 连接真实工厂

1. 管理员先[部署栖知中台](https://github.com/frogchou/qizhi_mg#readme)，批准需要的智能体版本，在控制台「Token 管理」中创建普通用户 Token，并指定可用知识库。已有中台的用户直接向管理员领取地址和自己的 Token。
2. 在**桌面应用**打开「设置 → 智能工厂 → 实时工厂」。中台地址填写服务根地址，例如 `https://factory.example.com`。使用中台指南中的 SSH 隧道时填写 `http://127.0.0.1:3010`。地址中不要加 `/console/`、`/v1` 或查询参数。`3014` 是第三方 API 网关端口。
3. 将个人 Token 原文填入「访问令牌」，点击「测试工厂连接」，看到令牌有效后点击「保存工厂设置」。打开左侧「智能工厂」，确认顶部显示「中台实况」，核对连接状态和可用智能体。
4. 点「新建需求」，先问“你能帮我做什么？”。要验证实际执行，可在「文件内容分析」就绪后附上无敏感内容的 `周报.md`，提交“请根据附件整理三条进展和一个待确认事项”。从工单详情查看执行记录，按提示补充资料、要求修改或验收，到「成果交付中心」打开正文并下载文件。

### 个人工单与团队事务

- 在「新建需求」提交独立工单。本人可以在「我的工单」跟进桌面、飞书和邮件等入口的需求，查看编排、节点进度与质检记录。交付面板支持 Markdown 标题、表格和来源链接。
- 连续协作时，在「事务」选择「仅自己」「指定成员」或「组织全员」，**进入事务后再下单**。在「工单资料」下载原始附件和生成文件，在「资料目录」归类，在「记忆与成果」查阅验收归档。负责人维护正式记忆和成员。
- **新加入的成员也能看到已有共享资料**，包括历史工单的原始需求、进度和文件。移除成员不会收回其已下载的副本。工单操作与验收仍由发起人处理。飞书群事务遵循原群的协作范围，待验收成果可在群里提前看到。

[工厂和事务操作说明](apps/desktop/src/features/factory/README.md) · [中台权限规则](https://github.com/frogchou/qizhi_mg/blob/main/docs/runbooks/transaction-collaboration.md)

## 智能体装配

管理员按[装配助手指南](https://github.com/frogchou/qizhi_agentsmaker#readme)部署服务并接通中台。用户在「设置 → 装配平台」勾选「使用独立装配平台」，填写装配服务根地址和**装配平台专用密钥**（`STUDIO_API_KEY`），依次点击「测试装配连接」和「保存装配设置」。中台个人 Token 用于智能工厂，装配服务访问中台的集成凭据仅供服务端使用。

勾选并保存后，左侧会出现「智能体装配」。在这里新建或继续一个项目，说明职责、编辑草稿、选择获准的中台能力。可以上传 `SKILL.md`、文件夹，也可多选 ZIP 和文本文件。大文件会自动分块上传。生成候选后查看文件结构、下载 ZIP 或使用样例试跑，再将指定版本提交中台审核。上传前移除密钥与私有配置，候选包会保留上传资料中的文件。

## 从源码运行和打包

本仓库是 React + TypeScript 前端和 Rust/Tauri 2 桌面应用。编译桌面端可以独立完成。前端预览只显示模拟数据，本机索引、凭据存储和实时工厂连接需要 Tauri 应用。

### 1. 准备工具

使用 Git、Node.js 22 的最新补丁版或 Node.js 24、pnpm 11.7.0 和稳定版 Rust。按 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)准备工具。

- Windows 使用 Visual Studio Build Tools 2022 的「使用 C++ 的桌面开发」、MSVC v143、Windows SDK 和 WebView2。安装 rustup 后在 PowerShell 执行 `rustup default stable-x86_64-pc-windows-msvc`。
- macOS 使用 Apple 芯片开发机，安装 Xcode 命令行工具（`xcode-select --install`）和原生 Rust 工具链。用 `rustc -vV` 核对主机目标为 `aarch64-apple-darwin`。

### 2. 克隆和启动

在 PowerShell 或终端中执行。若已有可按仓库版本运行 pnpm 的 Corepack，可跳过全局安装。首次安装和编译需要联网获取依赖。

```sh
npm install --global pnpm@11.7.0
git clone https://github.com/frogchou/qizhi.git
cd qizhi
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @qizhi/desktop tauri dev
```

看到桌面窗口后按[首次使用](#安装与首次使用)检查。在终端按 Ctrl+C 结束开发进程。Windows 开发模式不会替你安装系统索引服务，验证完整 NTFS 流程请使用安装器。

### 3. 验证与打包

以下命令从仓库根目录运行。请保留 pnpm 和 Cargo 锁文件。

```sh
pnpm --filter @qizhi/desktop check
pnpm --filter @qizhi/desktop exec vitest run
pnpm --filter @qizhi/desktop build
cargo fmt --check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

| 目标 | 在对应系统运行 | 默认输出目录 |
| --- | --- | --- |
| Windows x64 | `pnpm --filter @qizhi/desktop tauri build --bundles nsis` | `apps/desktop/src-tauri/target/release/bundle/nsis/` |
| macOS Apple 芯片 | `pnpm --filter @qizhi/desktop tauri build --bundles dmg` | `apps/desktop/src-tauri/target/release/bundle/dmg/` |

可选的界面测试使用 `pnpm --filter @qizhi/desktop e2e`。本地默认使用 Windows 上的 Chrome，其他安装位置通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定浏览器可执行文件。参见 [Playwright 配置](apps/desktop/playwright.config.ts)和[持续集成流程](.github/workflows/ci.yml)。

## 排查与反馈

| 现象 | 先检查 |
| --- | --- |
| 「今日」为空 | 核对允许和排除目录、文件类型、日期及索引状态。macOS 还要检查文件夹访问权限。 |
| 只能看到演示工单 | 用已安装应用或 `tauri dev` 打开，确认选择「实时工厂」并已保存。 |
| 连接失败或返回 401 / 403 | 检查根地址、证书、隧道和个人令牌有效期。请管理员核实角色和知识库权限。 |
| 能查列表但工单不刷新 | 请管理员检查反向代理的 SSE 长连接与缓冲设置。 |
| Windows 编译找不到 `link.exe` | 补齐 MSVC 和 Windows SDK，重开终端。 |

启用模型、知识库、装配服务或提交工单时，相关内容会交给对应服务处理。请只选择允许发送的资料。提交 [Issue](https://github.com/frogchou/qizhi/issues) 前移除路径、个人信息、工单内容和凭据。

[桌面应用](apps/desktop/README.md) · [前端模块](apps/desktop/src/features/README.md) · [Rust 核心](apps/desktop/src-tauri/README.md) · [手工检查](docs/testing/stage-0-1-manual-checklist.md)

仓库目前未附开源许可证。
