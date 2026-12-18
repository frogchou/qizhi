# Qizhi · 栖知

[中文](README.md) · [English](README_EN.md) · [Download](https://github.com/frogchou/qizhi/releases/latest) · [Deploy the factory](https://github.com/frogchou/qizhi_mg#readme) · [Deploy the assembly service](https://github.com/frogchou/qizhi_agentsmaker#readme)

Qizhi is a local-first workspace for Windows and macOS. Find the documents you changed today, collect selected files and knowledge base excerpts in a material basket, and send a snapshot to a local Codex session or your team's Smart Factory. Review the work, request revisions and download the result from the desktop.

| Goal | What you need |
| --- | --- |
| [Browse local files or try the demo](#install-and-try-it) | A supported computer |
| [Submit real work orders](#smart-factory) | The factory base URL and a personal token |
| [Build an agent](#agent-assembly) | A separate assembly server and its desktop key |
| [Run the latest source](#build-from-source) | Node.js, pnpm, Rust and platform build tools |

[Version 0.1.52](docs/releases/v0.1.52.md) renders Markdown tables in Codex replies, fixes opening and locating generated files on Windows, and supports chunked uploads in the independent assembly service. See [Releases](https://github.com/frogchou/qizhi/releases) for installers and release notes. Check the [Tauri configuration](apps/desktop/src-tauri/tauri.conf.json) for the version in your source checkout.

## Install and try it

Download a package from **Assets** on the [release page](https://github.com/frogchou/qizhi/releases/latest). Prebuilt packages run without Node.js or Rust. The labels below match the Chinese interface.

| Platform | Package | Installation |
| --- | --- | --- |
| Windows 10/11 x64 | `*_x64-setup.exe` | Approve the UAC prompt for the machine-wide installer and built-in NTFS indexing service. Check the WebView2 Runtime if the window is blank. |
| macOS 15 or later on Apple silicon | `*_aarch64.dmg` | Drag 栖知 to Applications and grant access to the work folders you choose. Check the release source if macOS flags an ad hoc signature. |

1. Under **设置 → 扫描与隐私**, choose **添加文件夹** in the allowed list, check file types and exclusions, then select **保存扫描范围**.
2. Create or edit a supported document in that folder. After the first index completes, find it under **今日** and open it. If the list stays empty, check the index status, date, permissions and exclusions.
3. For a local walkthrough, go to **设置 → 智能工厂**, select **演示模式**, save with **保存工厂设置** and open **智能工厂**. The demo uses simulated orders.

### Daily work

- [Today and Past](apps/desktop/src/features/today/README_EN.md) group files by folder. **过去** shows the latest modification per file over the five complete local calendar days before today. Windows loads local records first and syncs the NTFS index in the background. Updates wait while you select files or expand directories. Use **快速查找** to search by name or path on supported systems.
- The [material basket](apps/desktop/src/features/materials/README.md) holds local files and knowledge base items. Choose which snapshots to attach to a request, follow-up or Codex session. Removing a basket item leaves submitted copies intact.
- In **设置 → 连接服务**, configure RAGFlow for [search, answers and citations](apps/desktop/src/features/knowledge/README_EN.md), or an OpenAI-compatible service for Markdown summaries. JEV evaluation is optional. Your factory token has its own knowledge permissions.
- To use [local Codex sessions](apps/desktop/src/features/codex/README_EN.md), install and sign in to the [Codex CLI](https://developers.openai.com/codex/cli/) on your computer. The **Codex 工作** sidebar entry appears when Qizhi detects the CLI. After installation, use **设置 → Codex 工作 → 重新检测** to check again. Team work orders use the server runtime.

## Smart Factory

![Qizhi Smart Factory](docs/images/smart-factory-overview.png)

1. Ask the administrator for your personal token and the base URL of a [deployed factory](https://github.com/frogchou/qizhi_mg#readme). The administrator approves agent versions and grants dataset access in **Token 管理**.
2. In the desktop app, go to **设置 → 智能工厂 → 实时工厂**. Enter the server origin, such as `https://factory.example.com` or `http://127.0.0.1:3010` with the server guide's SSH tunnel. Omit `/console/`, `/v1` and query parameters. Port 3014 serves third-party integrations.
3. Paste the raw personal token into **访问令牌**, click **测试工厂连接**, then **保存工厂设置**. Open **智能工厂** and look for **中台实况**. If you see 401 or 403, check the endpoint, token expiry and permissions. For stalled live updates check SSE proxy buffering.
4. Use **新建需求** to ask “你能帮我做什么？” and check the ready agent catalog. Once **文件内容分析** is ready, attach a sample document and ask for a summary. Check the execution record, answer questions and accept or request changes. **成果交付中心** displays formatted text, sources and files.

For shared work, open **事务**, choose personal, selected members or the entire organization, then create an order inside the project. Members can organize attachments and download inputs and outputs from **工单资料**. The owner maintains membership and shared decisions. **New members can see previously shared orders and files.** Removing a member cannot revoke downloaded copies. Each requester retains control of their own order and acceptance. Feishu group orders follow their original group scope and the group can see results before acceptance.

[Factory walkthrough](apps/desktop/src/features/factory/README.md) · [Collaboration rules](https://github.com/frogchou/qizhi_mg/blob/main/docs/runbooks/transaction-collaboration.md)

## Agent assembly

After an administrator connects the [assembly service](https://github.com/frogchou/qizhi_agentsmaker#readme) to the factory, open **设置 → 装配平台**, enable **使用独立装配平台**, and enter the assembly server's base URL and desktop key (`STUDIO_API_KEY`). Click **测试装配连接** and **保存装配设置**. Keep the server-to-server integration key on the server.

Saving the enabled setting adds **智能体装配** to the sidebar. Open it to describe the job, edit the draft and select authorized resources. You can upload a `SKILL.md`, a folder, or multiple ZIP archives and text files. Qizhi sends large uploads in chunks. Review generated files, download a version, try a sample and submit a candidate for factory approval. Remove secrets from inputs before uploading. The package can retain the original files.

## Build from source

The desktop app uses React, TypeScript, Rust and Tauri 2. You can build it without a running factory. Use the Tauri app for native features and real connections. A browser preview uses simulated data.

Install Git, a recent Node.js 22 patch release or Node.js 24, pnpm 11.7.0 and stable Rust. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

- Windows requires Visual Studio Build Tools 2022 with Desktop development with C++, MSVC v143, the Windows SDK and WebView2. After installing rustup run `rustup default stable-x86_64-pc-windows-msvc`.
- On Apple silicon install the Xcode command line tools with `xcode-select --install`. Verify the Rust host is `aarch64-apple-darwin` with `rustc -vV`.

Use PowerShell or a terminal. Skip the global installation if Corepack already supplies the pinned pnpm. Keep both lockfiles.

```sh
npm install --global pnpm@11.7.0
git clone https://github.com/frogchou/qizhi.git
cd qizhi
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @qizhi/desktop tauri dev
```

Stop the dev process with Ctrl+C. Use an installed Windows build to test the bundled NTFS service. Run the following checks from the repository root.

```sh
pnpm --filter @qizhi/desktop check
pnpm --filter @qizhi/desktop exec vitest run
pnpm --filter @qizhi/desktop build
cargo fmt --check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

| Host | Command | Default output directory |
| --- | --- | --- |
| Windows x64 | `pnpm --filter @qizhi/desktop tauri build --bundles nsis` | `apps/desktop/src-tauri/target/release/bundle/nsis/` |
| Apple silicon | `pnpm --filter @qizhi/desktop tauri build --bundles dmg` | `apps/desktop/src-tauri/target/release/bundle/dmg/` |

For browser tests, run `pnpm --filter @qizhi/desktop e2e`. Local runs default to Chrome on Windows. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use another browser path. See [Playwright configuration](apps/desktop/playwright.config.ts) and [CI](.github/workflows/ci.yml).

## Data and feedback

Model calls, knowledge services, agent assembly and work orders can send content to the configured services. Only share authorized material. Remove paths, documents and credentials before filing an [issue](https://github.com/frogchou/qizhi/issues).

[Desktop app](apps/desktop/README.md) · [Frontend](apps/desktop/src/features/README.md) · [Rust core](apps/desktop/src-tauri/README.md) · [Manual checks](docs/testing/stage-0-1-manual-checklist.md)

This repository currently has no open-source license.
