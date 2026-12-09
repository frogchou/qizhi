use serde_json::{json, Value};
use std::io::{Cursor, Read};

#[tauri::command]
pub fn assembly_unpack_zip(request: tauri::ipc::Request<'_>) -> Result<Vec<Value>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => unpack(data),
        _ => Err("需要 ZIP 文件".into()),
    }
}

// Decode in memory. Never create paths or follow links on the host.
fn unpack(data: &[u8]) -> Result<Vec<Value>, String> {
    if data.len() > 16 * 1024 * 1024 {
        return Err("ZIP 压缩包不能超过 16 MiB".into());
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(data))
        .map_err(|_| "无法打开 ZIP，请检查压缩包是否完整")?;
    if zip.len() > 512 {
        return Err("ZIP 最多包含 512 项".into());
    }
    let mut files = Vec::new();
    let mut total = 0;
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|_| "无法解压，请使用未加密的普通 ZIP")?;
        if entry.is_dir() {
            continue;
        }
        let path = entry
            .name()
            .map_err(|_| "ZIP 文件名编码无效")?
            .replace('\\', "/");
        if path.len() > 1024
            || path.contains(':')
            || path.split('/').any(|s| matches!(s, "" | "." | ".."))
            || !entry.is_file()
            || entry.enclosed_name().is_none()
        {
            files.push(json!({"path":path.chars().take(200).collect::<String>(),"reason":"无效路径或链接"}));
            continue;
        }
        if entry.size() > 65536 {
            files.push(json!({"path":path,"reason":"单个文件超过 64 KiB"}));
            continue;
        }
        let mut bytes = Vec::new();
        (&mut entry)
            .take(65537)
            .read_to_end(&mut bytes)
            .map_err(|_| "ZIP 内容校验失败")?;
        total += bytes.len();
        if total > 4 * 1024 * 1024 || bytes.len() > 65536 {
            return Err("ZIP 展开内容超限，请只保留需要的资料".into());
        }
        files.push(match String::from_utf8(bytes) {
            Ok(content) => json!({"path":path,"content":content}),
            Err(_) => json!({"path":path,"reason":"非 UTF-8 文本"}),
        });
    }
    if files.is_empty() {
        return Err("ZIP 中没有文件".into());
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn unpack_text_only() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in [
            ("目录/SKILL.md", "工作流"),
            ("../escape", "bad"),
            ("big.py", &"x".repeat(65537)),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        let files = unpack(&zip.finish().unwrap().into_inner()).unwrap();
        assert_eq!(files[0]["content"], "工作流");
        assert!(files[1]["reason"].is_string() && files[2]["reason"].is_string());
        assert!(unpack(b"invalid").is_err());
    }
}
