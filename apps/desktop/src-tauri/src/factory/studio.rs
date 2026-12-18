use super::{Auth, ConnectionInput, FactoryBridge, Settings, bounded_json, route};
use reqwest::{Client, Method, header};
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;
use tauri::State;

const CONNECTION: &str = "请检查装配平台地址、专用密钥和本机凭据存储。";
const INVALID: &str = "装配平台请求参数无效。";
const WIRE: &str = "装配平台返回了无法识别的数据。";

// Only display known release errors with validated version numbers.
fn release_conflict(message: &str) -> bool {
    if matches!(
        message,
        "该版本已退役或绑定其他快照。"
            | "智能体已删除或正在退役，无法接收外部发布。"
            | "已安装的文件与此版本的封存摘要不符。"
            | "该标识属于已安装的智能体，请从对应的已安装版本发起升级。"
            | "生产实例与测试包的运行环境不兼容。"
            | "当前版本已达到可发布的最高版本号。"
            | "目标安装目录含有不同的封存内容。"
    ) {
        return true;
    }
    [
        "工厂已登记该版本的其他生成包，不能覆盖。请升级版本并重新生成后提审，建议使用 ",
        "该版本已退役，不能重复使用。请升级版本并重新生成后提审，建议使用 ",
        "目标版本必须高于该智能体的所有历史和待登记版本，建议使用 ",
    ]
    .iter()
    .any(|prefix| {
        let Some(tag) = message
            .strip_prefix(*prefix)
            .and_then(|s| s.strip_suffix('。'))
        else {
            return false;
        };
        tag.split('.').count() == 3
            && tag.split('.').all(|v| {
                (1..=9).contains(&v.len())
                    && v.bytes().all(|b| b.is_ascii_digit())
                    && (v == "0" || !v.starts_with('0'))
            })
    })
}

fn resource_conflict(message: &str) -> bool {
    let plain_id = |id: &str| {
        id.len() <= 160
            && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    };
    for prefix in [
        "本中台未提供该封包指定的知识库：",
        "本中台未提供该封包指定的能力：",
        "本中台未提供该封包指定的原生 Skill：",
    ] {
        if let Some(id) = message.strip_prefix(prefix) {
            return plain_id(id);
        }
    }
    if message == "本中台未提供该封包指定的原生运行时。" {
        return true;
    }
    let token = [
        "找不到匹配登记摘要的资源版本：",
        "资源已紧急停用：",
        "资源已下架：",
    ]
    .into_iter()
    .find_map(|prefix| message.strip_prefix(prefix));
    let Some((kind, token)) = token.and_then(|value| value.split_once('/')) else {
        return false;
    };
    let Some((id, version)) = token.split_once('@') else {
        return false;
    };
    if !matches!(kind, "skill" | "mcp") || !plain_id(id) || id.len() > 64 || version.len() > 64 {
        return false;
    }
    let core = match version.split_once(['-', '+']) {
        Some((core, suffix))
            if !suffix.is_empty()
                && suffix
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b".-".contains(&c)) =>
        {
            core
        }
        Some(_) => return false,
        None => version,
    };
    core.split('.').count() == 3
        && core
            .split('.')
            .all(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    List,
    AgentDetail,
    Contract,
    Create,
    Update,
    Archive,
    Message,
    Generate,
    EditDraft,
    Workspace,
    CandidateFiles,
    CandidateFile,
    ImportWorkspace,
    OperationDetail,
    Trial,
    TrialDetail,
    Task,
    Respond,
    Stop,
    Accept,
    Release,
    ReleaseDetail,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudioRequest {
    operation: Operation,
    id: Option<String>,
    version: Option<String>,
    interaction_id: Option<String>,
    base_package_digest: Option<String>,
    file_index: Option<u32>,
    page: Option<u32>,
    body: Option<Value>,
}

impl StudioRequest {
    fn target(&self) -> Result<(Method, String), String> {
        let agents = "/v1/assembly/agents";
        let id = self.id.as_deref().unwrap_or("");
        let version = self.version.as_deref().unwrap_or("");
        let interaction = self.interaction_id.as_deref().unwrap_or("");
        let base = self.base_package_digest.as_deref();
        if base.is_some_and(|v| {
            !matches!(
                self.operation,
                Operation::Workspace | Operation::CandidateFiles | Operation::CandidateFile
            ) || v.len() != 64
                || !v.bytes().all(|b| b.is_ascii_hexdigit())
        }) {
            return Err(INVALID.into());
        }
        if matches!(self.operation, Operation::CandidateFile) != self.file_index.is_some()
            || self.page.is_some() && self.file_index.is_none()
        {
            return Err(INVALID.into());
        }
        if matches!(self.operation, Operation::Respond) != !interaction.is_empty()
            || (!interaction.is_empty() && !route::valid_id(interaction))
        {
            return Err(INVALID.into());
        }
        if (!id.is_empty() && !route::valid_id(id))
            || (!version.is_empty() && !route::valid_id(version))
        {
            return Err(INVALID.into());
        }
        let target = match (&self.operation, id, version) {
            (Operation::List, "", "") => (Method::GET, agents.into()),
            (Operation::Contract, "", "") => (Method::GET, "/v1/assembly/contract".into()),
            (Operation::Create, "", "") => (Method::POST, agents.into()),
            (_, "", _) => return Err(INVALID.into()),
            (Operation::AgentDetail, id, "") => (Method::GET, format!("{agents}/{id}")),
            (Operation::CandidateFiles | Operation::CandidateFile, id, "") => {
                let digest = base.ok_or(INVALID)?;
                let root = format!("{agents}/{id}/candidates/{digest}/files");
                let path = match (self.file_index, self.page) {
                    (Some(index), Some(page)) => format!("{root}/{index}/pages/{page}"),
                    (Some(index), None) => format!("{root}/{index}"),
                    _ => root,
                };
                (Method::GET, path)
            }
            (Operation::Update, id, "") => (Method::PATCH, format!("{agents}/{id}")),
            (Operation::Archive, id, "") => (Method::DELETE, format!("{agents}/{id}")),
            (Operation::Message, id, "") => (Method::POST, format!("{agents}/{id}/messages")),
            (Operation::EditDraft, id, "") => (Method::PATCH, format!("{agents}/{id}/draft")),
            (Operation::Generate, id, "") => (Method::POST, format!("{agents}/{id}/generate")),
            (Operation::Workspace, id, "") => (
                Method::GET,
                match base {
                    Some(digest) => format!("{agents}/{id}/workspace?basePackageDigest={digest}"),
                    None => format!("{agents}/{id}/workspace"),
                },
            ),
            (Operation::ImportWorkspace, id, "") => {
                (Method::POST, format!("{agents}/{id}/workspace"))
            }
            (Operation::OperationDetail, id, "") => {
                (Method::GET, format!("/v1/assembly/operations/{id}"))
            }
            (Operation::Trial, id, "") => (Method::POST, format!("{agents}/{id}/trials")),
            (Operation::TrialDetail, id, "") => (Method::GET, format!("/v1/assembly/trials/{id}")),
            (Operation::Task, id, "") => (Method::GET, format!("/v1/assembly/trials/{id}/task")),
            (Operation::Respond, id, "") => (
                Method::POST,
                format!("/v1/assembly/trials/{id}/interactions/{interaction}/respond"),
            ),
            (Operation::Stop, id, "") => (Method::POST, format!("/v1/assembly/trials/{id}/stop")),
            (Operation::Accept, id, "") => {
                (Method::POST, format!("/v1/assembly/trials/{id}/accept"))
            }
            (Operation::Release, id, "") => (Method::POST, format!("{agents}/{id}/releases")),
            (Operation::ReleaseDetail, _, "") => return Err(INVALID.into()),
            (Operation::ReleaseDetail, id, version) => {
                (Method::GET, format!("{agents}/{id}/releases/{version}"))
            }
            _ => return Err(INVALID.into()),
        };
        let writes_body = target.0 == Method::POST || target.0 == Method::PATCH;
        if writes_body != self.body.is_some() || self.body.as_ref().is_some_and(|v| !v.is_object())
        {
            return Err(INVALID.into());
        }
        Ok(target)
    }
}

async fn request(
    client: &Client,
    auth: Auth,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let workspace = path
        .split('?')
        .next()
        .is_some_and(|p| p.ends_with("/workspace"));
    let mut request = client
        .request(method, format!("{}{path}", auth.endpoint))
        .bearer_auth(auth.token)
        .header(header::ACCEPT, "application/json")
        .timeout(Duration::from_secs(if workspace {
            600
        } else if path.ends_with("/generate") {
            120
        } else {
            30
        }));
    if let Some(body) = body {
        let bytes = serde_json::to_vec(&body).map_err(|_| INVALID)?;
        if !workspace && bytes.len() > 512 * 1024 {
            return Err("装配请求超过大小限制。".into());
        }
        request = request
            .header(header::CONTENT_TYPE, "application/json")
            .body(bytes);
    }
    studio_response(request, workspace).await
}

async fn studio_response(
    request: reqwest::RequestBuilder,
    workspace: bool,
) -> Result<Value, String> {
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "装配请求超时，请刷新记录确认进度。"
        } else {
            "无法连接装配平台，请检查地址、网络和证书。"
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        if status.as_u16() == 409
            && let Ok(body) = bounded_json(&mut response, 4096).await
            && let Some(reason) = body.get("message").and_then(Value::as_str)
            && (resource_conflict(reason)
                || release_conflict(reason)
                || matches!(
                    reason,
                    "草稿已更新或尚未就绪，请刷新并核对草稿"
                        | "请等待当前装配操作完成"
                        | "试跑尚未完成。"
                        | "验收轮次已变化，请刷新测试记录后重试。"
                        | "试跑记录与所选候选快照不匹配。"
                        | "仍有必需的自动测试未通过。"
                        | "请先认可此候选的测试结果"
                        | "样例工单需完成验收，并由装配者认可此次试跑。"
                ))
        {
            return Err(format!("{reason}（HTTP 409）"));
        }
        let reason = match status.as_u16() {
            400 | 422 if workspace => {
                "请检查资料的路径、重名、文本编码或 ZIP 格式，使用未加密的普通 ZIP。"
            }
            413 if workspace => "连接的装配服务或代理拒绝接收资料，请检查服务版本与代理设置。",
            507 if workspace => "装配平台可用存储空间不足，请清理空间后重试。",
            409 if workspace => "资料修订或上传进度已变化，请刷新资料后重新上传。",
            300..=399 => "请将装配平台连接设置为重定向后的最终地址。",
            401 | 403 => "装配平台拒绝访问，请检查专用密钥与操作权限。",
            404 => "装配平台未找到此资源或接口，请刷新并检查服务版本。",
            400 | 422 => "装配平台未接受这些参数，请检查当前版本和填写的内容。",
            409 => "装配版本或试跑状态与该操作冲突，请刷新后检查。",
            _ => "装配平台未完成请求，请检查服务状态。",
        };
        return Err(format!("{reason}（HTTP {}）", status.as_u16()));
    }
    if status.as_u16() == 204 {
        return Ok(Value::Null);
    }
    if workspace {
        let bytes = response.bytes().await.map_err(|_| WIRE)?;
        return serde_json::from_slice(&bytes).map_err(|_| WIRE.into());
    }
    bounded_json(&mut response, super::MAX_JSON)
        .await
        .map_err(|_| WIRE.into())
}

#[tauri::command]
pub fn assembly_get_settings(state: State<'_, FactoryBridge>) -> Result<Settings, String> {
    state.assembly.settings().map_err(|_| CONNECTION.into())
}

#[tauri::command]
pub fn assembly_save_settings(
    state: State<'_, FactoryBridge>,
    input: ConnectionInput,
) -> Result<Settings, String> {
    state.assembly.save(input).map_err(|_| CONNECTION.into())
}

#[tauri::command]
pub async fn assembly_test_connection(
    state: State<'_, FactoryBridge>,
    input: ConnectionInput,
) -> Result<(), String> {
    let auth = state.assembly.for_test(input).map_err(|_| CONNECTION)?;
    check_health(&state.client, auth).await
}

async fn check_health(client: &Client, auth: Auth) -> Result<(), String> {
    let health = request(client, auth, Method::GET, "/v1/assembly/health", None).await?;
    if health["status"] != "ok"
        || health["service"] != "qizhi-assembly-platform"
        || health["apiVersion"] != 1
    {
        return Err(WIRE.into());
    }
    Ok(())
}

#[tauri::command]
pub async fn assembly_request(
    state: State<'_, FactoryBridge>,
    input: StudioRequest,
) -> Result<Value, String> {
    let (method, path) = input.target()?;
    let auth = state.assembly.for_live().map_err(|_| CONNECTION)?;
    request(&state.client, auth, method, &path, input.body).await
}

fn workspace_zip_path(agent_id: &str, revision: &str, bytes: usize) -> Result<String, String> {
    let revision = revision.parse::<u64>().map_err(|_| INVALID)?;
    if !route::valid_id(agent_id) || bytes == 0 || revision == 0 {
        return Err(INVALID.into());
    }
    Ok(format!(
        "/v1/assembly/agents/{agent_id}/workspace-zip?revision={revision}"
    ))
}

async fn send_workspace_zip(
    client: &Client,
    auth: Auth,
    path: &str,
    bytes: Vec<u8>,
) -> Result<Value, String> {
    let content_type = if path.contains("/workspace-upload?") {
        "application/octet-stream"
    } else {
        "application/zip"
    };
    let request = client
        .post(format!("{}{path}", auth.endpoint))
        .bearer_auth(auth.token)
        .header(header::ACCEPT, "application/json")
        .header(header::CONTENT_TYPE, content_type)
        .timeout(Duration::from_secs(600))
        .body(bytes);
    studio_response(request, true).await
}

#[tauri::command]
pub async fn assembly_import_workspace_zip(
    state: State<'_, FactoryBridge>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID.into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .ok_or(INVALID)
    };
    let mut path = workspace_zip_path(
        header("x-studio-agent")?,
        header("x-studio-revision")?,
        bytes.len(),
    )?;
    if request.headers().contains_key("x-studio-upload") {
        let upload = uuid::Uuid::parse_str(header("x-studio-upload")?).map_err(|_| INVALID)?;
        let offset = header("x-studio-offset")?
            .parse::<u64>()
            .map_err(|_| INVALID)?;
        let last = header("x-studio-final")?;
        if !matches!(last, "0" | "1") {
            return Err(INVALID.into());
        }
        path = format!(
            "{}&upload={upload}&offset={offset}&final={last}",
            path.replace("/workspace-zip?", "/workspace-upload?")
        );
    }
    let auth = state.assembly.for_live().map_err(|_| CONNECTION)?;
    send_workspace_zip(&state.client, auth, &path, bytes.to_vec()).await
}

const MAX_CANDIDATE_ZIP: u64 = 145 * 1024 * 1024;

fn candidate_request_valid(agent_id: &str, digest: &str) -> bool {
    route::valid_id(agent_id) && digest.len() == 64 && digest.bytes().all(|c| c.is_ascii_hexdigit())
}

async fn send_candidate_package(
    client: &Client,
    auth: Auth,
    agent_id: &str,
    digest: &str,
    file: tokio::fs::File,
) -> Result<(), String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use futures_util::{StreamExt, stream};
    use std::io;
    use tokio::io::AsyncReadExt;

    let metadata = file.metadata().await.map_err(|_| "无法读取所选 ZIP。")?;
    let size = metadata.len();
    if !metadata.is_file() || size == 0 {
        return Err("请选择非空 ZIP 文件。".into());
    }
    if size > MAX_CANDIDATE_ZIP {
        return Err("候选 ZIP 不能超过 145 MiB。".into());
    }

    let prefix = format!(r#"{{"packageDigest":"{digest}","archiveBase64":""#);
    let suffix = br#""}"#;
    let length = prefix.len() as u64 + size.div_ceil(3) * 4 + suffix.len() as u64;
    // Three-byte-aligned batches keep padding confined to the final base64 group.
    let archive = stream::try_unfold((file, size), |(mut file, left)| async move {
        if left == 0 {
            return Ok(None);
        }
        let size = left.min(48 * 1024);
        let mut bytes = vec![0; size as usize];
        file.read_exact(&mut bytes).await?;
        Ok::<_, io::Error>(Some((
            STANDARD.encode(bytes).into_bytes(),
            (file, left - size),
        )))
    });
    let body = stream::once(async move { Ok(prefix.into_bytes()) })
        .chain(archive)
        .chain(stream::once(async { Ok(suffix.to_vec()) }));
    let request = client
        .post(format!(
            "{}/v1/assembly/agents/{agent_id}/candidates",
            auth.endpoint
        ))
        .bearer_auth(auth.token)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_LENGTH, length)
        .timeout(Duration::from_secs(600))
        .body(reqwest::Body::wrap_stream(body));
    let receipt = studio_response(request, false).await?;
    if receipt["agentId"] != agent_id || receipt["packageDigest"] != digest {
        return Err(WIRE.into());
    }
    Ok(())
}

#[tauri::command]
pub async fn assembly_import_package(
    app: tauri::AppHandle,
    state: State<'_, FactoryBridge>,
    agent_id: String,
    digest: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    if !candidate_request_valid(&agent_id, &digest) {
        return Err(INVALID.into());
    }
    let auth = state.assembly.for_live().map_err(|_| CONNECTION)?;
    let selected = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("ZIP", &["zip"])
            .blocking_pick_file()
    })
    .await
    .map_err(|_| "无法打开文件选择窗口。")?;
    let Some(selected) = selected else {
        return Ok(false);
    };
    let path = selected.into_path().map_err(|_| "无法读取所选 ZIP。")?;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|_| "无法读取所选 ZIP。")?;
    send_candidate_package(
        &state.client,
        auth,
        &agent_id,
        &digest.to_ascii_lowercase(),
        file,
    )
    .await?;
    Ok(true)
}

#[tauri::command]
pub async fn assembly_export_package(
    app: tauri::AppHandle,
    state: State<'_, FactoryBridge>,
    agent_id: String,
    digest: String,
) -> Result<bool, String> {
    if !candidate_request_valid(&agent_id, &digest) {
        return Err(INVALID.into());
    }
    let path = format!("/v1/assembly/agents/{agent_id}/candidates/{digest}/archive");
    let file_name = format!("{agent_id}-{}.zip", &digest[..12]);
    let auth = state.assembly.for_live().map_err(|_| CONNECTION)?;
    tauri::async_runtime::spawn_blocking(move || {
        super::download::download(app, auth, path, file_name, Some(MAX_CANDIDATE_ZIP))
    })
    .await
    .map_err(|_| "下载中断，请重试。".to_owned())?
}

#[tauri::command]
pub async fn assembly_download(
    app: tauri::AppHandle,
    state: State<'_, FactoryBridge>,
    trial_id: String,
    artifact_id: String,
    file_name: String,
) -> Result<bool, String> {
    if !route::valid_id(&trial_id) || !route::valid_id(&artifact_id) {
        return Err(INVALID.into());
    }
    let path = format!("/v1/assembly/trials/{trial_id}/artifacts/{artifact_id}");
    let auth = state.assembly.for_live().map_err(|_| CONNECTION)?;
    tauri::async_runtime::spawn_blocking(move || {
        super::download::download(app, auth, path, file_name, None)
    })
    .await
    .map_err(|_| "下载中断，请重试。".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn binds_operations_to_studio_routes_and_validates_parameters() {
        let parse = |value| {
            serde_json::from_value::<StudioRequest>(value)
                .unwrap()
                .target()
        };
        let digest = "c".repeat(64);
        assert_eq!(
            parse(json!({"operation":"editDraft","id":"reporter","body":{}})).unwrap(),
            (Method::PATCH, "/v1/assembly/agents/reporter/draft".into())
        );
        assert_eq!(parse(json!({"operation":"candidateFile","id":"reporter","basePackageDigest":digest,"fileIndex":2,"page":1})).unwrap(),
                   (Method::GET,format!("/v1/assembly/agents/reporter/candidates/{digest}/files/2/pages/1")));
        assert!(
            parse(
                json!({"operation":"candidateFiles","id":"reporter","basePackageDigest":"latest"})
            )
            .is_err()
        );
        assert!(parse(json!({"operation":"candidateFile","id":"reporter","fileIndex":0})).is_err());
        assert!(parse(json!({"operation":"candidateFiles","id":"reporter","basePackageDigest":digest,"fileIndex":1})).is_err());
        assert_eq!(
            parse(json!({"operation":"archive","id":"reporter"})).unwrap(),
            (Method::DELETE, "/v1/assembly/agents/reporter".into())
        );
        assert_eq!(
            parse(json!({"operation":"agentDetail","id":"reporter"})).unwrap(),
            (Method::GET, "/v1/assembly/agents/reporter".into())
        );
        assert_eq!(
            parse(json!({"operation":"message","id":"reporter","body":{"message":"补充工作说明","requestId":"turn-2","revision":2}})).unwrap(),
            (Method::POST, "/v1/assembly/agents/reporter/messages".into())
        );
        assert_eq!(
            parse(json!({"operation":"releaseDetail","id":"reporter","version":"1.0.1"})).unwrap(),
            (
                Method::GET,
                "/v1/assembly/agents/reporter/releases/1.0.1".into()
            )
        );
        for invalid in [
            json!({"operation":"update","id":"a/../b","body":{}}),
            json!({"operation":"trialDetail","id":"a","body":{}}),
            json!({"operation":"release","id":"..","body":{}}),
            json!({"operation":"trial","id":"a"}),
            json!({"operation":"agentDetail","id":"reporter","body":{}}),
            json!({"operation":"message","id":"reporter"}),
            json!({"operation":"message","id":"reporter","version":"1.0.0","body":{}}),
            json!({"operation":"message","id":"a/b","body":{}}),
        ] {
            assert!(parse(invalid).is_err());
        }
    }

    #[test]
    fn workspace_zip_accepts_large_files_and_posts_unchanged_binary_with_auth() {
        use std::io::{BufRead, BufReader};
        let path = workspace_zip_path("writer", "7", 50 * 1024 * 1024 + 1).unwrap();
        assert!(workspace_zip_path("writer", "7", usize::MAX).is_ok());
        assert!(workspace_zip_path("writer", "7", 0).is_err());
        assert!(workspace_zip_path("../writer", "7", 1).is_err());
        assert!(workspace_zip_path("writer", "7&extra", 1).is_err());
        let bytes = [b'P', b'K', 0, 128, 255, 13, 10];
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut lines = Vec::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                lines.push(line.trim_end().to_ascii_lowercase());
            }
            assert_eq!(
                lines[0],
                "post /v1/assembly/agents/writer/workspace-zip?revision=7 http/1.1"
            );
            assert!(
                lines
                    .iter()
                    .any(|line| line == "authorization: bearer fixture")
            );
            assert!(
                lines
                    .iter()
                    .any(|line| line == "content-type: application/zip")
            );
            let mut body = [0; 7];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(body, bytes);
            let response = r#"{"revision":8}"#;
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{response}",
                response.len()
            )
            .unwrap();
        });
        tauri::async_runtime::block_on(async {
            let client = Client::builder().no_proxy().build().unwrap();
            let auth = Auth {
                endpoint,
                token: "fixture".into(),
            };
            let receipt = send_workspace_zip(&client, auth, &path, bytes.to_vec())
                .await
                .unwrap();
            assert_eq!(receipt["revision"], 8);
        });
        server.join().unwrap();
    }

    #[test]
    fn import_streams_large_candidates_with_the_sealed_digest() {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        use std::{
            fs::File,
            io::{BufRead, BufReader, Seek},
        };

        let mut fixture = tempfile::tempfile().unwrap();
        if let Some(path) = std::env::var_os("STUDIO_TEST_CANDIDATE_ZIP") {
            std::io::copy(&mut File::open(path).unwrap(), &mut fixture).unwrap();
        } else {
            fixture.set_len(33 * 1024 * 1024 + 1).unwrap();
        }
        fixture.rewind().unwrap();
        let mut expected = Vec::new();
        fixture.read_to_end(&mut expected).unwrap();
        fixture.rewind().unwrap();
        let digest = "b".repeat(64);
        let expected_digest = digest.clone();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut length = None;
            let mut headers = Vec::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                let line = line.trim_end().to_ascii_lowercase();
                if let Some(n) = line.strip_prefix("content-length: ") {
                    length = Some(n.parse::<usize>().unwrap());
                }
                headers.push(line);
            }
            assert_eq!(
                headers[0],
                "post /v1/assembly/agents/writer/candidates http/1.1"
            );
            assert!(headers.iter().any(|h| h == "authorization: bearer fixture"));
            assert!(
                headers
                    .iter()
                    .any(|h| h == "content-type: application/json")
            );
            let mut body = vec![0; length.unwrap()];
            reader.read_exact(&mut body).unwrap();
            let json: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(json["packageDigest"], expected_digest);
            assert!(
                STANDARD
                    .decode(json["archiveBase64"].as_str().unwrap())
                    .unwrap()
                    == expected
            );
            let response = json!({"agentId":"writer","packageDigest": expected_digest}).to_string();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{response}",
                response.len()
            )
            .unwrap();
        });
        tauri::async_runtime::block_on(async {
            let client = Client::builder().no_proxy().build().unwrap();
            let auth = || Auth {
                endpoint: endpoint.clone(),
                token: "fixture".into(),
            };
            send_candidate_package(
                &client,
                auth(),
                "writer",
                &digest,
                tokio::fs::File::from_std(fixture),
            )
            .await
            .unwrap();
            let oversized = tempfile::tempfile().unwrap();
            oversized.set_len(MAX_CANDIDATE_ZIP + 1).unwrap();
            assert!(
                send_candidate_package(
                    &client,
                    auth(),
                    "writer",
                    &digest,
                    tokio::fs::File::from_std(oversized)
                )
                .await
                .unwrap_err()
                .contains("145 MiB")
            );
        });
        server.join().unwrap();
    }

    #[test]
    fn health_checks_the_authenticated_service_identity_and_api_version() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            for service in ["qizhi-assembly-platform", "wrong-service"] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut headers = [0; 4096];
                let read = stream.read(&mut headers).unwrap();
                let request = String::from_utf8_lossy(&headers[..read]).to_ascii_lowercase();
                assert!(request.starts_with("get /v1/assembly/health http/1.1"));
                assert!(request.contains("authorization: bearer studio-test-key"));
                let body = json!({"status":"ok","service":service,"apiVersion":1}).to_string();
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            let client = Client::builder().no_proxy().build().unwrap();
            let auth = || Auth {
                endpoint: endpoint.clone(),
                token: "studio-test-key".into(),
            };
            assert!(check_health(&client, auth()).await.is_ok());
            assert_eq!(check_health(&client, auth()).await.unwrap_err(), WIRE);
        });
        server.join().unwrap();
    }

    #[test]
    fn trial_conflicts_report_recognized_resource_ids_only() {
        assert!(!resource_conflict(&format!(
            "本中台未提供该封包指定的知识库：{}",
            "x".repeat(161)
        )));
        let generic = "装配版本或试跑状态与该操作冲突，请刷新后检查。（HTTP 409）";
        let cases = [
            (
                "工厂已登记该版本的其他生成包，不能覆盖。请升级版本并重新生成后提审，建议使用 1.0.1。",
                "工厂已登记该版本的其他生成包，不能覆盖。请升级版本并重新生成后提审，建议使用 1.0.1。（HTTP 409）",
            ),
            (
                "工厂已登记该版本的其他生成包，不能覆盖。请升级版本并重新生成后提审，建议使用 1.0.1。\nprivate",
                generic,
            ),
            (
                "找不到匹配登记摘要的资源版本：skill/editorial@1.0.0",
                "找不到匹配登记摘要的资源版本：skill/editorial@1.0.0（HTTP 409）",
            ),
            (
                "找不到匹配登记摘要的资源版本：mcp/rates@2.1.0-beta",
                "找不到匹配登记摘要的资源版本：mcp/rates@2.1.0-beta（HTTP 409）",
            ),
            (
                "本中台未提供该封包指定的知识库：kb-901",
                "本中台未提供该封包指定的知识库：kb-901（HTTP 409）",
            ),
            (
                "本中台未提供该封包指定的知识库：kb-901\nprivate-body",
                generic,
            ),
            (
                "找不到匹配登记摘要的资源版本：other/editorial@1.0.0",
                generic,
            ),
            (
                "找不到匹配登记摘要的资源版本：skill/editorial@not-a-version",
                generic,
            ),
            ("SQLSTATE: unrelated private information", generic),
        ];
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let service = thread::spawn(move || {
            for (value, _) in cases {
                let (mut socket, _) = listener.accept().unwrap();
                let mut buf = [0; 4096];
                socket.read(&mut buf).unwrap();
                let body = json!({"message":value}).to_string();
                write!(
                    socket,
                    "HTTP/1.1 409 Conflict\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            let client = Client::builder().no_proxy().build().unwrap();
            for (_, expected) in cases {
                let auth = Auth {
                    endpoint: endpoint.clone(),
                    token: "studio-test-key".into(),
                };
                assert_eq!(
                    request(
                        &client,
                        auth,
                        Method::POST,
                        "/v1/assembly/agents/a/trials",
                        Some(json!({}))
                    )
                    .await
                    .unwrap_err(),
                    expected
                );
            }
        });
        service.join().unwrap();
    }
}
