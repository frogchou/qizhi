# Codex Workspace

[中文](README.md) | [English](README_EN.md) | [Feature modules](../README_EN.md)

The Codex workspace appears in the sidebar when Qizhi finds the local Codex CLI. After installing it, switch back to Qizhi or select **设置 → Codex 工作 → 重新检测**. Sign in to Codex locally before running tasks. Qizhi reuses that session.

- `CodexPage.tsx`: project, conversation, runtime state, and orchestration.
- `CodexConversation.tsx`: messages, process events, approvals, and interruption.
- `CodexReply.tsx` renders Markdown tables and file actions in streaming replies and saved conversations.
- `CodexContextPanel.tsx` shows project materials, source status and generated files. It lets users open a file or reveal it in its folder.
- `CodexPendingMaterials.tsx`: pending materials sent from Today or Knowledge.
- `CodexArtifactUploadDialog.tsx`: upload generated artifacts to RAGFlow.
- `CodexDestinationDialog.tsx`: choose a destination project/conversation and confirm snapshots.

The backend manages project working directories. File access, approvals, network access, MCP, skills, and plugins follow the user's local Codex configuration.
