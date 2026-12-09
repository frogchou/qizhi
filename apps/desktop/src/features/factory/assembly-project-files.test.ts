import { describe, expect, it, vi } from "vitest";
import {
  prepareProjectFiles,
  serverDirectory,
  validWorkspace,
  type ProjectFile,
} from "./assembly-project-files";

function selected(path: string, body: string | Uint8Array, type = "") {
  const data = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const read = vi.fn(async () => data.buffer);
  const file = new File([new Uint8Array(data)], path.split("/").pop()!, {
    type,
  });
  Object.defineProperties(file, {
    webkitRelativePath: { value: path },
    arrayBuffer: { value: read },
    slice: {
      value: (start: number, end: number) => ({
        text: async () => new TextDecoder().decode(data.slice(start, end)),
      }),
    },
  });
  return { file, read };
}
function stored(path: string, bytes = 1): ProjectFile {
  return {
    path: "inputs/" + path,
    bytes,
    sha256: "a".repeat(64),
    kind: "input",
  };
}

describe("组装项目资料", () => {
  it("独立装配允许带密钥的配置并保留 ZIP 内相对路径", async () => {
    const unzip = vi.fn(async () => [
      { path: "poster/SKILL.md", content: "按文档执行" },
      {
        path: "poster/config.json",
        content: '{"quote_api_token":"test-value"}',
      },
      { path: "poster/scripts/run.py", content: "print(1)" },
      { path: "../outside.md", content: "bad" },
      { path: "poster/__pycache__/a.pyc", reason: "缓存" },
    ]);
    const result = await prepareProjectFiles(
      [selected("poster.zip", "fixture").file],
      [],
      { unzip },
    );
    expect(unzip).toHaveBeenCalledOnce();
    expect(result.files.map((f) => f.path)).toEqual([
      "poster/SKILL.md",
      "poster/config.json",
      "poster/scripts/run.py",
    ]);
    expect(result.skipped).toHaveLength(2);
    expect(result.files[1].content).toContain("test-value");
    const config = selected("config.json", '{"api_key":"testing-value"}');
    expect(
      (await prepareProjectFiles([config.file], [], { unzip })).files,
    ).toHaveLength(1);
  });

  it("保留 Skill 目录、参考资料、脚本、BOM 和换行，筛除凭据与非文本", async () => {
    const accepted = [
      ["画册/SKILL.md", "\uFEFF# 原始格式\r\n"],
      ["画册/references/规则.txt", "你好"],
      ["画册/scripts/run", "#!/bin/sh\necho ok"],
      ["画册/.env.example", "API_KEY=${SERVICE_KEY}\nHOST=127.0.0.1"],
    ];
    const blocked = [
      selected("画册/.env", "API_KEY=private"),
      selected("画册/credentials.json", "{}"),
      selected("画册/api-keys.json", "{}"),
      selected("画册/.git/config", ""),
      selected("画册/.ssh/id_ed25519", ""),
      selected("画册/node_modules/a/index.js", "code"),
      selected("画册/preview.png", "not sent"),
      selected("画册/unknown.xyz", "unknown"),
      selected("画册/thesis.md", new Uint8Array(65537)),
      selected("画册/../escape.md", ""),
      selected("C:/private/home.md", ""),
    ];
    const rejected = [
      selected("画册/reference.toml", 'api_key = "actual-private-value"'),
      selected("画册/.env.example", "API_KEY=real-value"),
      selected("画册/README.md", "authorization: Basic dXNlcjp0ZXN0"),
      selected("画册/notes.txt", "DB_URL=https://admin:ab@site"),
      selected("画册/.env.dev.example", "API_KEY=${APP_KEY:-literal-key}"),
      selected(
        "画册/private-in-text.md",
        "-----BEGIN OPENSSH PRIVATE KEY-----",
      ),
      selected("画册/invalid.txt", new Uint8Array([255])),
      selected("画册/bytes.txt", "a\u0000b"),
    ];
    const result = await prepareProjectFiles(
      [
        ...accepted.map(([path, content]) => selected(path, content).file),
        ...blocked.map((input) => input.file),
        ...rejected.map((input) => input.file),
      ],
      [],
    );
    expect(result.files).toEqual(
      accepted.map(([path, content]) => ({ path, content })),
    );
    expect(result.skipped).toHaveLength(blocked.length + rejected.length);
    for (const item of blocked) expect(item.read).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("actual-private-value");
  });
  it("按资料合并后的数量与大小限制导入，替换与生成源码不重复占用配额", async () => {
    const existing = Array.from({ length: 32 }, (_, i) =>
      stored("skill/" + i + ".md"),
    );
    const source = {
      ...stored("test", 200000),
      kind: "source" as const,
      path: "agent/main.ts",
    };
    await expect(
      prepareProjectFiles(
        [selected("skill/5.md", "替换").file],
        [...existing, source],
      ),
    ).resolves.toMatchObject({
      files: [{ path: "skill/5.md", content: "替换" }],
    });
    await expect(
      prepareProjectFiles([selected("skill/new.md", "新").file], existing),
    ).rejects.toThrow("32");
    await expect(
      prepareProjectFiles(
        [selected("skill/new.md", "新").file],
        [stored("a", 65536), stored("b", 65536), stored("c", 65536)],
      ),
    ).rejects.toThrow("192 KiB");
  });
  it("从服务器允许的根目录构造路径，拒绝越界、无效和本机绝对路径", () => {
    const root = "/srv/skills/";
    expect(serverDirectory(root, "")).toBe("/srv/skills");
    expect(serverDirectory(root, "项目/x")).toBe("/srv/skills/项目/x");
    expect(serverDirectory(root, "/srv/skills/项目/x/")).toBe(
      "/srv/skills/项目/x",
    );
    expect(serverDirectory("D:\\imports", "图片/文档")).toBe(
      "D:\\imports\\图片\\文档",
    );
    expect(serverDirectory("D:\\imports", "D:\\imports\\skills")).toBe(
      "D:\\imports\\skills",
    );
    for (const path of [
      "../outside",
      "/srv/skills-other",
      "/srv",
      "/",
      "C:\\data",
      "a//b",
    ])
      expect(() => serverDirectory(root, path)).toThrow();
  });
  it("只展示当前草稿带有可核验文件元数据的目录清单", () => {
    const value = {
      draftId: "a",
      revision: 1,
      location: "/state/a",
      candidateId: null,
      files: [stored("skill.md")],
      importRoots: [],
    };
    expect(validWorkspace(value, "a")).toBe(true);
    expect(validWorkspace(value, "b")).toBe(false);
    expect(
      validWorkspace(
        { ...value, files: [{ ...value.files[0], kind: "source" }] },
        "a",
      ),
    ).toBe(false);
  });
});
