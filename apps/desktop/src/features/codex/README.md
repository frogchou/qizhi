# Codex 工作

[中文](README.md) | [English](README_EN.md) | [功能模块](../README.md)

栖知检测到本机 Codex CLI 后在主菜单显示「Codex 工作」。安装后切回栖知，或在「设置 → Codex 工作」点击「重新检测」。运行任务前请在本机 Codex 中登录，栖知会复用登录状态。

- `CodexPage.tsx`：项目、会话、运行状态与整体编排。
- `CodexConversation.tsx`：消息、过程事件、审批和中断。
- `CodexReply.tsx` 渲染实时和历史回复中的 Markdown 表格及文件操作。
- `CodexContextPanel.tsx` 展示项目资料、来源状态和生成物，支持打开文件及定位到所在目录。
- `CodexPendingMaterials.tsx`：从今日或知识库发送来的待处理资料。
- `CodexArtifactUploadDialog.tsx`：把生成物上传至 RAGFlow。
- `CodexDestinationDialog.tsx`：选择目标项目和会话并确认资料快照。

项目工作目录由后端管理。文件访问、操作审批、网络、MCP、skills 和插件均沿用本机 Codex 配置。

在会话输入区点击「从资料筐添加」，选择资料并确认添加到当前会话。桌面服务创建本轮待用资料，下一条用户消息携带相应交接编号。添加动作会保留编辑中的消息，用户仍可从本轮资料逐项移除。
