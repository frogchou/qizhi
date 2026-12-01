use std::{
    io::{Cursor, Read},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::State;

use super::{FactoryBridge, connection::Auth, download::artifact_response, route};
use crate::openai::content::extract_summary_text_from_bytes;

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum PreviewKind {
    Text,
    Zip,
    Slides,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum FilePreview {
    Text { body: String },
    Archive { names: Vec<String>, total: usize },
    Slides { body: String },
}

fn read_preview(
    auth: Auth,
    task_id: &str,
    artifact_id: &str,
    kind: PreviewKind,
) -> Result<FilePreview, String> {
    const TOO_LARGE: &str = "文件超过在线预览大小，请下载原文件查看。";
    const MAX_ARCHIVE_NAMES: usize = 200;
    let limit = match kind {
        PreviewKind::Text => 512 * 1024,
        PreviewKind::Zip | PreviewKind::Slides => 16 * 1024 * 1024,
    };
    let path = route::artifact(task_id, artifact_id)?;
    let response = artifact_response(auth, &path, Duration::from_secs(30))?;
    let expected = response.content_length();
    if expected.is_some_and(|size| size > limit) {
        return Err(TOO_LARGE.into());
    }
    let mut bytes = Vec::new();
    let size = response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "归档内容读取中断，请重新打开预览。")? as u64;
    if size > limit {
        return Err(TOO_LARGE.into());
    }
    if expected.is_some_and(|length| size != length) {
        return Err("归档内容不完整，请重新打开预览。".into());
    }

    match kind {
        PreviewKind::Text => {
            let body = String::from_utf8(bytes)
                .ok()
                .filter(|text| !text.contains('\0'))
                .ok_or("文件无法按 UTF-8 文本显示，请下载原文件查看。")?;
            let body = body
                .strip_prefix('\u{feff}')
                .map(str::to_owned)
                .unwrap_or(body);
            Ok(FilePreview::Text { body })
        }
        PreviewKind::Zip => {
            let zip = zip::ZipArchive::new(Cursor::new(bytes))
                .map_err(|_| "无法读取 ZIP 文件目录，请下载原文件查看。")?;
            let names = zip
                .file_names()
                .take(MAX_ARCHIVE_NAMES)
                .map(|name| {
                    name.map(|name| name.chars().take(300).collect())
                        .map_err(|_| "ZIP 文件目录包含无法读取的条目。")
                })
                .collect::<Result<_, _>>()?;
            Ok(FilePreview::Archive {
                names,
                total: zip.len(),
            })
        }
        PreviewKind::Slides => {
            let body = extract_summary_text_from_bytes(&bytes, "pptx")
                .map_err(|_| "未能提取幻灯片文字，请下载原文件查看。")?;
            Ok(FilePreview::Slides { body })
        }
    }
}

#[tauri::command]
pub(crate) async fn factory_preview_campus_file(
    state: State<'_, FactoryBridge>,
    task_id: String,
    artifact_id: String,
    kind: PreviewKind,
) -> Result<FilePreview, String> {
    let auth = state.connection.for_live()?;
    tauri::async_runtime::spawn_blocking(move || read_preview(auth, &task_id, &artifact_id, kind))
        .await
        .map_err(|_| "归档预览读取中断。".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn reads_authenticated_archive_directory_and_presentation_text() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(
            "ppt/slides/slide1.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"<a:p><a:t>Preview result</a:t></a:p>")
            .unwrap();
        let archive = zip.finish().unwrap().into_inner();
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", server.local_addr().unwrap());
        let auth = || Auth {
            endpoint: endpoint.clone(),
            token: "test-only".into(),
        };
        let serve = thread::spawn(move || {
            for bytes in [archive.as_slice(), archive.as_slice(), b"\0bad"] {
                let (mut socket, _) = server.accept().unwrap();
                let mut request = BufReader::new(&socket);
                let mut line = String::new();
                request.read_line(&mut line).unwrap();
                assert!(line.starts_with("GET /v1/tasks/order/artifacts/result HTTP/1.1"));
                let mut authenticated = false;
                loop {
                    line.clear();
                    request.read_line(&mut line).unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                    authenticated |=
                        line.eq_ignore_ascii_case("authorization: Bearer test-only\r\n");
                }
                assert!(authenticated);
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                )
                .unwrap();
                socket.write_all(bytes).unwrap();
            }
        });
        assert!(read_preview(auth(), "order", "../result", PreviewKind::Zip).is_err());
        assert_eq!(
            read_preview(auth(), "order", "result", PreviewKind::Zip).unwrap(),
            FilePreview::Archive {
                names: vec!["ppt/slides/slide1.xml".into()],
                total: 1,
            }
        );
        assert_eq!(
            read_preview(auth(), "order", "result", PreviewKind::Slides).unwrap(),
            FilePreview::Slides {
                body: "Preview result".into(),
            }
        );
        assert!(read_preview(auth(), "order", "result", PreviewKind::Text).is_err());
        serve.join().unwrap();
    }
}
