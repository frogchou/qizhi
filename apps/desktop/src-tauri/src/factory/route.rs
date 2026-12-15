use std::collections::HashSet;
use url::form_urlencoded;

const INVALID: &str = "该工厂请求地址或参数无效。";

pub(super) fn valid_id(value: &str) -> bool {
    // Dynamic resource names are single URL segments, including semver build metadata.
    let decoded = value.replace("%2B", "+").replace("%2b", "+");
    !decoded.is_empty()
        && decoded.len() <= 160
        && decoded != "."
        && decoded != ".."
        && decoded
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.+@".contains(&c))
}

fn collection(name: &str) -> bool {
    matches!(
        name,
        "agents"
            | "tasks"
            | "quality"
            | "assets"
            | "runtimes"
            | "sources"
            | "monitor"
            | "deliveries"
            | "packages"
    )
}

fn valid_query(name: &str, query: &str) -> bool {
    let mut seen = HashSet::new();
    !query.is_empty()
        && form_urlencoded::parse(query.as_bytes()).all(|(key, value)| {
            if !seen.insert(key.to_string())
                || value.is_empty()
                || value.len() > 512
                || value.chars().any(char::is_control)
            {
                return false;
            }
            match (name, key.as_ref()) {
                ("changes", "after") => {
                    value.len() <= 192
                        && value
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
                }
                ("changes", "waitMs") => value.parse::<u32>().is_ok_and(|v| v <= 25_000),
                ("changes", _) => false,
                ("agents", "search") => value.encode_utf16().count() <= 160,
                (_, "limit" | "offset") => {
                    value.bytes().all(|c| c.is_ascii_digit()) && value.parse::<u32>().is_ok()
                }
                (
                    _,
                    "state" | "area" | "agentId" | "version" | "sourceSystem" | "taskId" | "status"
                    | "runtime" | "kind" | "source",
                ) => true,
                _ => false,
            }
        })
}

pub(super) fn validate(method: &str, path: &str) -> Result<(), String> {
    if path.len() > 4096 || path.contains(['\\', '#']) || path.chars().any(char::is_control) {
        return Err(INVALID.to_owned());
    }
    let (route, query) = path
        .split_once('?')
        .map_or((path, None), |(a, b)| (a, Some(b)));
    let parts: Vec<_> = route.split('/').collect();
    let allowed = match (method, parts.as_slice(), query) {
        ("GET", ["", "v1", "session"], None)
        | ("POST", ["", "v1", "knowledge", "knowledge_datasets_list"], None) => true,
        ("GET" | "POST", ["", "v1", "factory", "knowledge-systems"], None) => true,
        ("GET" | "POST", ["", "v1", "schedules"], None) => true,
        ("POST", ["", "v1", "schedules", id], None) => valid_id(id),
        ("GET", ["", "v1", "schedules", id, "runs"], cursor) => {
            valid_id(id)
                && cursor.is_none_or(|raw| {
                    let Some(value) = raw.strip_prefix("before=") else {
                        return false;
                    };
                    if value.len() > 40 || value.contains('&') {
                        return false;
                    }
                    let decoded = value.replace("%3A", ":").replace("%3a", ":");
                    decoded.ends_with('Z') && chrono::DateTime::parse_from_rfc3339(&decoded).is_ok()
                })
        }
        ("GET" | "POST", ["", "v1", "transactions"], None) => true,
        ("GET", ["", "v1", "transactions", "people"], None) => true,
        ("GET" | "PATCH", ["", "v1", "transactions", id], None)
        | (
            "POST",
            [
                "",
                "v1",
                "transactions",
                id,
                "tasks" | "materials" | "decisions",
            ],
            None,
        ) => valid_id(id),
        ("GET", ["", "v1", "transactions", id, "files", task], None) => {
            valid_id(id) && valid_id(task)
        }
        ("POST", ["", "v1", "transactions", id, "decisions", memory, "revoke"], None) => {
            valid_id(id) && valid_id(memory)
        }
        (
            "GET",
            [
                "",
                "v1",
                "transactions",
                id,
                "pages",
                "tasks" | "memory",
                cursor,
            ],
            None,
        ) => valid_id(id) && cursor.len() == 36 && uuid::Uuid::parse_str(cursor).is_ok(),
        ("GET", ["", "v1", "factory", name], query) if collection(name) || *name == "changes" => {
            query.is_none_or(|q| valid_query(name, q))
        }
        ("GET", ["", "v1", "factory", "overview"], None) => true,
        ("GET" | "POST", ["", "v1", "factory", "assemblies" | "assembly-resources"], None) => true,
        ("GET", ["", "v1", "factory", "assemblies", draft], None) => valid_id(draft),
        (
            "GET",
            [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "workspace" | "fixed-case-baseline",
            ],
            None,
        )
        | (
            "POST",
            [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "workspace",
                "read" | "import",
            ],
            None,
        ) => valid_id(draft),
        (
            "GET",
            [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "candidates",
                candidate,
                "source",
            ],
            None,
        ) => valid_id(draft) && valid_id(candidate),
        (
            "POST",
            [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "save" | "suggest" | "generate" | "delete" | "runs" | "publish",
            ],
            None,
        ) => valid_id(draft),
        (
            "POST",
            [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "operations",
                record,
                "stop",
            ]
            | [
                "",
                "v1",
                "factory",
                "assemblies",
                draft,
                "runs",
                record,
                "accept" | "optimize",
            ],
            None,
        ) => valid_id(draft) && valid_id(record),
        (
            "POST",
            [
                "",
                "v1",
                "factory",
                "assembly-resources",
                "skill" | "mcp",
                resource,
                version,
                "state",
            ],
            None,
        ) => valid_id(resource) && valid_id(version),
        (
            "GET",
            [
                "",
                "v1",
                "factory",
                "assembly-resources",
                "skill" | "mcp",
                resource,
                version,
            ],
            None,
        ) => valid_id(resource) && valid_id(version),
        ("GET", ["", "v1", "factory", "agents", agent, "status"], None)
        | ("POST", ["", "v1", "factory", "agents", agent, "delete"], None) => valid_id(agent),
        (
            "GET",
            [
                "",
                "v1",
                "factory",
                "agents",
                agent,
                "versions",
                version,
                "upgrade",
            ],
            None,
        ) => valid_id(agent) && valid_id(version),
        ("GET", ["", "v1", "tasks" | "agents"], None) => true,
        ("GET", ["", "v1", "tasks", task] | ["", "v1", "tasks", task, "interactions"], None) => {
            valid_id(task)
        }
        ("GET", ["", "v1", "tasks", task, "interactions", interaction], None) => {
            valid_id(task) && valid_id(interaction)
        }
        ("POST", ["", "v1", "tasks"] | ["", "v1", "factory", "releases"], None) => true,
        ("POST", ["", "v1", "tasks", task, "stop" | "review" | "approve"], None) => valid_id(task),
        (
            "POST",
            [
                "",
                "v1",
                "tasks",
                task,
                "interactions",
                interaction,
                "respond" | "cancel",
            ],
            None,
        ) => valid_id(task) && valid_id(interaction),
        (
            "POST",
            ["", "v1", "agents", agent, "versions", version, "approve"]
            | [
                "",
                "v1",
                "factory",
                "agents",
                agent,
                "versions",
                version,
                "offline" | "delete",
            ],
            None,
        ) => valid_id(agent) && valid_id(version),
        _ => false,
    };
    if allowed {
        Ok(())
    } else {
        Err(INVALID.to_owned())
    }
}

pub(super) fn artifact(task: &str, artifact: &str) -> Result<String, String> {
    if !valid_id(task) || !valid_id(artifact) {
        return Err(INVALID.to_owned());
    }
    Ok(format!("/v1/tasks/{task}/artifacts/{artifact}"))
}

pub(super) fn transaction_file(
    id: &str,
    task: &str,
    kind: &str,
    file: &str,
) -> Result<String, String> {
    if !valid_id(id)
        || !valid_id(task)
        || !matches!(kind, "inputs" | "artifacts")
        || !valid_id(file)
    {
        return Err(INVALID.to_owned());
    }
    Ok(format!("/v1/transactions/{id}/files/{task}/{kind}/{file}"))
}

pub(super) fn transaction_result(id: &str, memory_id: &str, index: u32) -> Result<String, String> {
    if !valid_id(id) || !valid_id(memory_id) {
        return Err(INVALID.to_owned());
    }
    Ok(format!("/v1/transactions/{id}/results/{memory_id}/{index}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schedules_restrict_methods_ids_and_run_cursors() {
        for (method, path) in [
            ("GET", "/v1/schedules"),
            ("POST", "/v1/schedules"),
            ("POST", "/v1/schedules/abc-1"),
            ("GET", "/v1/schedules/abc-1/runs"),
            (
                "GET",
                "/v1/schedules/abc-1/runs?before=2026-12-14T02%3A00%3A00.000Z",
            ),
        ] {
            assert!(validate(method, path).is_ok(), "{method} {path}");
        }
        for (method, path) in [
            ("DELETE", "/v1/schedules/abc"),
            ("GET", "/v1/schedules?ownerId=other"),
            ("POST", "/v1/schedules/../runs"),
            ("GET", "/v1/schedules/../runs"),
            ("POST", "/v1/schedules/a/runs"),
            ("GET", "/v1/schedules/a/runs?before=bad"),
            (
                "GET",
                "/v1/schedules/a/runs?before=2026-12-14T02%3A00%3A00.000Z&limit=50",
            ),
            (
                "GET",
                "/v1/schedules/a/runs?before=2026-12-14T02%3A00%3A00.000Z&before=2026-12-14T02%3A00%3A00.000Z",
            ),
        ] {
            assert!(validate(method, path).is_err(), "{method} {path}");
        }
    }

    #[test]
    fn allows_only_expected_routes_and_query_parameters() {
        assert!(validate("GET", "/v1/transactions").is_ok());
        assert!(validate("POST", "/v1/transactions").is_ok());
        assert!(validate("GET", "/v1/transactions/t").is_ok());
        assert!(validate("PATCH", "/v1/transactions/t").is_ok());
        assert!(validate("POST", "/v1/transactions/t/tasks").is_ok());
        assert!(validate("POST", "/v1/transactions/t/materials").is_ok());
        assert!(validate("GET", "/v1/transactions/people").is_ok());
        assert!(validate("POST", "/v1/transactions/t/decisions").is_ok());
        assert!(validate("POST", "/v1/transactions/t/decisions/m/revoke").is_ok());
        assert!(validate("POST", "/v1/transactions/t/decisions/../revoke").is_err());
        assert!(validate("GET", "/v1/transactions/t/files/abc").is_ok());
        assert!(validate("GET", "/v1/transactions/t/files/abc/inputs/f").is_err());
        assert_eq!(
            transaction_file("t", "abc", "inputs", "f").unwrap(),
            "/v1/transactions/t/files/abc/inputs/f"
        );
        assert!(transaction_file("t", "abc", "artifacts", "f").is_ok());
        assert!(transaction_file("t", "abc", "unknown", "f").is_err());
        assert!(transaction_file("t", "../", "inputs", "f").is_err());
        assert!(transaction_file("t", "abc", "artifacts", "%2F").is_err());
        assert!(validate("GET", "/v1/transactions/t/materials").is_err());
        assert!(
            validate(
                "GET",
                "/v1/transactions/t/pages/tasks/f3779599-5296-44c1-9576-e664261364ab"
            )
            .is_ok()
        );
        assert!(validate("GET", "/v1/transactions/t/pages/tasks/%2F").is_err());
        assert!(validate("PATCH", "/v1/transactions").is_err());
        assert!(validate("POST", "/v1/transactions/../tasks").is_err());
        assert!(validate("GET", "/v1/transactions/t/results/m/0").is_err());
        assert!(transaction_result("t", "../m", 0).is_err());
        assert_eq!(
            transaction_result("t", "m", 0).unwrap(),
            "/v1/transactions/t/results/m/0"
        );
        for path in [
            "/v1/factory/changes?after=ab.x-_2&waitMs=25000",
            "/v1/factory/quality?state=awaiting_review&offset=20&limit=5",
            "/v1/factory/agents?search=%E7%A8%8E%25_%2B&runtime=native&status=offline&offset=20",
            "/v1/tasks/abc-A/interactions",
            "/v1/factory/agents/alpha/status",
            "/v1/factory/agents/alpha/versions/1.2.3%2Bbuild/upgrade",
            "/v1/factory/assemblies",
            "/v1/factory/assemblies/options",
            "/v1/factory/assemblies/draft",
            "/v1/factory/assemblies/draft/workspace",
            "/v1/factory/assemblies/draft/fixed-case-baseline",
            "/v1/factory/assemblies/draft/candidates/snapshot/source",
            "/v1/factory/assembly-resources",
            "/v1/factory/assembly-resources/skill/rules/1.2.0",
            "/v1/tasks/capability-options",
        ] {
            assert!(validate("GET", path).is_ok(), "{path}");
        }
        for path in [
            "/v1/factory/agents/alpha/versions/1.2.3%2Bbuild/offline",
            "/v1/agents/alpha/versions/1.2.3/approve",
            "/v1/factory/releases",
            "/v1/tasks/t/review",
            "/v1/tasks/t/stop",
            "/v1/factory/agents/alpha/delete",
            "/v1/factory/agents/alpha/versions/1.0.1/delete",
            "/v1/factory/assemblies",
            "/v1/factory/assemblies/draft/save",
            "/v1/factory/assemblies/draft/workspace/read",
            "/v1/factory/assemblies/draft/workspace/import",
            "/v1/factory/assemblies/draft/suggest",
            "/v1/factory/assemblies/draft/generate",
            "/v1/factory/assemblies/draft/operations/job/stop",
            "/v1/factory/assemblies/draft/runs",
            "/v1/factory/assemblies/draft/runs/trial/accept",
            "/v1/factory/assemblies/draft/runs/trial/optimize",
            "/v1/factory/assemblies/draft/publish",
            "/v1/factory/assemblies/draft/delete",
            "/v1/factory/assembly-resources",
            "/v1/factory/assembly-resources/mcp/reader/0.1.0/state",
        ] {
            assert!(validate("POST", path).is_ok(), "{path}");
        }
        for path in [
            "//elsewhere/v1/factory/overview",
            "/v1/factory/changes?after=a&after=b",
            "/v1/factory/changes?waitMs=25001",
            "/v1/factory/agents?redirect=http://host",
            "/v1/factory/tasks?search=unrelated",
            "/v1/factory/agents/alpha/versions/1.2.3/upgrade?file=extra",
            "/v1/factory/agents?search=first&search=second",
            "/v1/factory/%2e%2e",
            "/v1/tasks/..",
            "/v1/tasks/a%2Fb",
            "/v1/tasks/t/artifacts/a",
            "/internal/v1/instances",
        ] {
            assert!(validate("GET", path).is_err(), "{path}");
        }
        assert!(validate("POST", "/v1/agents/discover").is_err());
        for (method, path) in [
            ("GET", "/v1/factory/agents/a/delete"),
            ("POST", "/v1/factory/agents/a/status"),
            ("DELETE", "/v1/factory/agents/a/delete"),
            ("POST", "/v1/factory/agents/../delete"),
            ("POST", "/v1/factory/agents/a/delete?force=1"),
            ("POST", "/v1/factory/agents/a/versions/1.0.0/delete?force=1"),
            ("POST", "/v1/factory/assemblies/../save"),
            ("GET", "/v1/factory/assemblies/draft/save"),
            ("GET", "/v1/factory/assemblies/draft/workspace/read"),
            ("POST", "/v1/factory/assemblies/draft/workspace"),
            ("POST", "/v1/factory/assemblies/%2f/workspace/import"),
            ("POST", "/v1/factory/assemblies/draft/workspace/other"),
            (
                "POST",
                "/v1/factory/assemblies/draft/workspace/read?path=file",
            ),
            ("GET", "/v1/factory/assemblies/draft/runs/trial/optimize"),
            ("POST", "/v1/factory/assemblies/draft/runs/%2F/optimize"),
            (
                "POST",
                "/v1/factory/assembly-resources/all/id/version/state",
            ),
            (
                "POST",
                "/v1/factory/assemblies/draft/runs/missing/accept?override=1",
            ),
            ("GET", "/v1/factory/agents/%2e%2e/status"),
            ("GET", "/v1/tasks/t/stop"),
        ] {
            assert!(validate(method, path).is_err(), "{method} {path}");
        }
        assert!(validate("PUT", "/v1/tasks").is_err());
        let long_search = format!("/v1/factory/agents?search={}", "a".repeat(161));
        assert!(validate("GET", &long_search).is_err());
        assert!(artifact("t", "../a").is_err());
    }
}
