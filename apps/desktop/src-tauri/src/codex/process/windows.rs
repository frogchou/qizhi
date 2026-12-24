use std::path::{Path, PathBuf};

type Invocation = (PathBuf, Vec<String>);
const SCRIPT: &str = r"node_modules\@openai\codex\bin\codex.js";

pub(super) fn resolve(selected: Option<&str>) -> Option<Invocation> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs: Vec<_> = std::env::split_paths(&path)
        .filter(|p| p.is_absolute())
        .collect();
    let npm = std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("npm"));
    let desktop =
        std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join(r"OpenAI\Codex\bin"));
    discover(
        selected.map(Path::new),
        &dirs,
        npm.as_deref(),
        desktop.as_deref(),
    )
}

fn discover(
    selected: Option<&Path>,
    dirs: &[PathBuf],
    npm: Option<&Path>,
    desktop: Option<&Path>,
) -> Option<Invocation> {
    let find = |name: &str| dirs.iter().map(|dir| dir.join(name)).find(|p| p.is_file());
    // Resolve npm shims without passing a user-selected path to cmd.exe.
    let npm_at = |dir: &Path| {
        let script = dir.join(SCRIPT);
        if !script.is_file() {
            return None;
        }
        let local = dir.join("node.exe");
        let node = if local.is_file() {
            local
        } else {
            find("node.exe")?
        };
        Some((node, vec![script.to_str()?.to_owned()]))
    };
    if let Some(path) = selected {
        if !path.is_absolute() || !path.is_file() {
            return None;
        }
        let name = path.file_name()?.to_str()?;
        if name.eq_ignore_ascii_case("codex.cmd") {
            return npm_at(path.parent()?);
        }
        if path.ends_with(SCRIPT) {
            return npm_at(path.ancestors().nth(5)?);
        }
        return name
            .eq_ignore_ascii_case("codex.exe")
            .then(|| (path.to_owned(), vec![]));
    }
    if let Some(exe) = find("codex.exe") {
        return Some((exe, vec![]));
    }
    if let Some(invocation) = ["codex.cmd", "node.exe"]
        .into_iter()
        .find_map(|name| {
            dirs.iter()
                .filter(|dir| dir.join(name).is_file())
                .find_map(|dir| npm_at(dir))
        })
        .or_else(|| npm.and_then(npm_at))
    {
        return Some(invocation);
    }
    // Desktop uses opaque build IDs, so prefer the most recently updated binary.
    let bin = desktop?;
    let exe = std::iter::once(bin.join("codex.exe"))
        .chain(
            std::fs::read_dir(bin)
                .ok()?
                .flatten()
                .map(|entry| entry.path().join("codex.exe")),
        )
        .filter(|path| path.is_file())
        .max_by_key(|path| path.metadata().and_then(|m| m.modified()).ok())?;
    Some((exe, vec![]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: PathBuf) -> PathBuf {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, []).unwrap();
        path
    }

    #[test]
    fn codex_windows_priority_and_explicit_override() {
        let temp = tempfile::tempdir().unwrap();
        let node_dir = temp.path().join("Node 目录");
        let npm = temp.path().join("npm");
        let desktop = temp.path().join("desktop");
        let dirs = [node_dir.clone(), npm.clone()];
        let resolve =
            |selected: Option<&Path>| discover(selected, &dirs, Some(&npm), Some(&desktop));
        let desktop_exe = file(desktop.join("build/codex.exe"));
        assert_eq!(resolve(None).unwrap().0, desktop_exe);
        let node = file(node_dir.join("node.exe"));
        let default_script = file(npm.join(SCRIPT));
        assert_eq!(resolve(None).unwrap().1, [default_script.to_str().unwrap()]);
        let script = file(node_dir.join(SCRIPT));
        assert_eq!(
            resolve(None).unwrap(),
            (node, vec![script.to_str().unwrap().to_owned()])
        );
        let shim = file(npm.join("codex.cmd"));
        assert_eq!(resolve(None), resolve(Some(&default_script)));
        let exe = file(node_dir.join("codex.exe"));
        assert_eq!(resolve(None).unwrap().0, exe);
        assert_eq!(
            resolve(Some(&shim)).unwrap().1,
            [default_script.to_str().unwrap()]
        );
        assert!(resolve(Some(Path::new("codex.exe"))).is_none());
        assert!(resolve(Some(&file(npm.join("other.cmd")))).is_none());
    }

    #[test]
    #[ignore = "requires a local Codex installation"]
    fn codex_windows_local_handshake() {
        use crate::codex::{AppServerProcess, CodexInstallationProbe, CodexInstallationState};
        let status = CodexInstallationProbe::detect();
        println!(
            "{:?} {:?}",
            CodexInstallationProbe::launcher_path(None),
            status.version
        );
        assert_eq!(status.state, CodexInstallationState::Ready);
        let server = AppServerProcess::spawn().unwrap();
        server.request("initialize", serde_json::json!({"clientInfo":{"name":"qizhi-check","version":"0.1.0"},"capabilities":{"experimentalApi":true}}), std::time::Duration::from_secs(10)).unwrap();
        server.notify("initialized", serde_json::json!({})).unwrap();
        server
            .request(
                "windowsSandbox/readiness",
                serde_json::json!({}),
                std::time::Duration::from_secs(10),
            )
            .unwrap();
        server.shutdown();
    }
}
