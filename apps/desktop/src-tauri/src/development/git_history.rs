use super::path_text;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

const PAGE_SIZE: usize = 60;
const OUTPUT_LIMIT: u64 = 12 * 1024 * 1024;
const GIT_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GitRef {
    name: String,
    kind: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitCommit {
    id: String,
    parents: Vec<String>,
    author: String,
    committed_at: String,
    subject: String,
    refs: Vec<GitRef>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHistoryPage {
    repository: String,
    branch: Option<String>,
    head: Option<String>,
    revision: String,
    offset: usize,
    has_more: bool,
    commits: Vec<GitCommit>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitChangedFile {
    status: String,
    path: String,
    previous_path: Option<String>,
    project_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDetails {
    message: String,
    parents: Vec<String>,
    files: Vec<GitChangedFile>,
}

struct Repository {
    root: PathBuf,
    prefix: String,
}

async fn git(dir: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new("git");
    command
        .current_dir(dir)
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "-c",
            "log.showSignature=false",
        ])
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for name in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_NAMESPACE",
    ] {
        command.env_remove(name);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "未找到 Git，请确认 Git 在 PATH 中。".to_owned()
        } else {
            format!("启动 Git 失败。{error}")
        }
    })?;
    let mut stdout = child
        .stdout
        .take()
        .expect("Git stdout is piped")
        .take(OUTPUT_LIMIT + 1);
    let mut stderr = child
        .stderr
        .take()
        .expect("Git stderr is piped")
        .take(32 * 1024);
    tokio::time::timeout(GIT_TIMEOUT, async {
        let mut data = Vec::new();
        let mut errors = Vec::new();
        tokio::try_join!(
            stdout.read_to_end(&mut data),
            stderr.read_to_end(&mut errors)
        )
        .map_err(|error| error.to_string())?;
        if data.len() as u64 > OUTPUT_LIMIT {
            return Err("Git 输出过大，无法完整读取此请求。".into());
        }
        drop(stderr);
        drop(stdout);
        let status = child.wait().await.map_err(|error| error.to_string())?;
        Ok(Output {
            status,
            stdout: data,
            stderr: errors,
        })
    })
    .await
    .map_err(|_| "读取 Git 记录超时。".to_string())?
}

fn git_error(output: &Output) -> String {
    format!(
        "读取 Git 记录失败。{}",
        String::from_utf8_lossy(&output.stderr).trim()
    )
}

async fn git_text(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = git(dir, args).await?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(git_error(&output))
    }
}

impl Repository {
    async fn find(root: &str) -> Result<Option<Self>, String> {
        let path =
            std::fs::canonicalize(root).map_err(|error| format!("无法打开项目目录。{error}"))?;
        if !path.is_dir() {
            return Err("请选择项目目录。".into());
        }
        let output = git(&path, &["rev-parse", "--show-toplevel", "--show-prefix"]).await?;
        if !output.status.success() {
            if String::from_utf8_lossy(&output.stderr).contains("not a git repository") {
                return Ok(None);
            }
            return Err(git_error(&output));
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let (root, prefix) = text.split_once('\n').ok_or("Git 未返回工作区路径。")?;
        Ok(Some(Self {
            root: PathBuf::from(root.trim_end_matches('\r')),
            prefix: prefix.trim_end_matches(['\r', '\n']).into(),
        }))
    }

    fn pathspec(&self, path: &str) -> Result<String, String> {
        if path.is_empty()
            || path.contains(['\\', '\0'])
            || Path::new(path)
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err("星图文件路径无效。".into());
        }
        Ok(format!("{}{path}", self.prefix))
    }
}

fn is_commit_id(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

async fn optional_ref(dir: &Path, args: &[&str]) -> Result<Option<String>, String> {
    let output = git(dir, args).await?;
    if output.status.success() {
        Ok(Some(String::from_utf8_lossy(&output.stdout).trim().into()))
    } else if output.status.code() == Some(1) && output.stderr.is_empty() {
        Ok(None)
    } else {
        Err(git_error(&output))
    }
}

fn commit_refs(text: &str) -> HashMap<&str, Vec<GitRef>> {
    let mut by_commit: HashMap<&str, Vec<GitRef>> = HashMap::new();
    for line in text.lines() {
        let fields: Vec<_> = line.split('\0').collect();
        let [reference, target, peeled, ""] = fields.as_slice() else {
            continue;
        };
        let (kind, name) = if let Some(name) = reference.strip_prefix("refs/heads/") {
            ("branch", name)
        } else if let Some(name) = reference.strip_prefix("refs/tags/") {
            ("tag", name)
        } else if let Some(name) = reference.strip_prefix("refs/remotes/") {
            ("remote", name)
        } else {
            continue;
        };
        let id = if peeled.is_empty() { target } else { peeled };
        by_commit.entry(id).or_default().push(GitRef {
            name: name.into(),
            kind,
        });
    }
    by_commit
}

async fn history(
    repo: &Repository,
    path: Option<&str>,
    offset: usize,
    expected_revision: Option<&str>,
) -> Result<GitHistoryPage, String> {
    let (head, branch, refs) = tokio::try_join!(
        optional_ref(&repo.root, &["rev-parse", "--quiet", "--verify", "HEAD"]),
        optional_ref(&repo.root, &["symbolic-ref", "--short", "--quiet", "HEAD"]),
        git_text(
            &repo.root,
            &[
                "for-each-ref",
                "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)",
                "refs/heads",
                "refs/remotes",
                "refs/tags",
            ]
        ),
    )?;
    let revision = format!(
        "{:x}",
        Sha256::digest(format!(
            "{}\0{}\0{refs}",
            head.as_deref().unwrap_or(""),
            branch.as_deref().unwrap_or("")
        ))
    );
    let offset = if expected_revision == Some(&revision) {
        offset
    } else {
        0
    };
    let skip = format!("--skip={offset}");
    let limit = format!("--max-count={}", PAGE_SIZE + 1);
    let spec = path.map(|value| repo.pathspec(value)).transpose()?;
    let mut args = vec![
        "log",
        "--branches",
        "--remotes",
        "--tags",
        "--topo-order",
        "--parents",
        "--no-notes",
        "-z",
        "--encoding=UTF-8",
        "--format=%H%x00%P%x00%an%x00%cI%x00%s",
        &skip,
        &limit,
    ];
    if let Some(id) = head.as_deref() {
        args.push(id);
    }
    if let Some(path) = spec.as_deref() {
        args.extend(["--full-history", "--simplify-merges", "--", path]);
    }
    let raw = if head.is_none() && refs.is_empty() {
        String::new()
    } else {
        git_text(&repo.root, &args).await?
    };
    let refs = commit_refs(&refs);
    let fields: Vec<_> = raw.split_terminator('\0').collect();
    let mut commits: Vec<_> = fields
        .chunks_exact(5)
        .map(|row| GitCommit {
            id: row[0].into(),
            parents: row[1].split_whitespace().map(str::to_owned).collect(),
            author: row[2].into(),
            committed_at: row[3].into(),
            subject: row[4].into(),
            refs: refs.get(row[0]).cloned().unwrap_or_default(),
        })
        .collect();
    let has_more = commits.len() > PAGE_SIZE;
    commits.truncate(PAGE_SIZE);
    Ok(GitHistoryPage {
        repository: path_text(&repo.root),
        branch,
        head,
        revision,
        offset,
        has_more,
        commits,
    })
}

fn changed_files(raw: &str, prefix: &str) -> Result<Vec<GitChangedFile>, String> {
    let mut fields = raw.split_terminator('\0');
    let mut result = Vec::new();
    while let Some(status) = fields.next() {
        let first = fields.next().ok_or("Git 未返回完整的文件变更。")?;
        let (path, previous_path) = if status.starts_with(['R', 'C']) {
            (
                fields.next().ok_or("Git 未返回重命名目标。")?,
                Some(first.into()),
            )
        } else {
            (first, None)
        };
        result.push(GitChangedFile {
            status: status.into(),
            path: path.into(),
            previous_path,
            project_path: if status == "D" {
                None
            } else {
                path.strip_prefix(prefix).map(str::to_owned)
            },
        });
    }
    Ok(result)
}

async fn commit_details(repo: &Repository, id: &str) -> Result<GitCommitDetails, String> {
    if !is_commit_id(id) {
        return Err("Git 提交哈希无效。".into());
    }
    let raw = git_text(
        &repo.root,
        &[
            "show",
            "--no-patch",
            "--no-notes",
            "--encoding=UTF-8",
            "--format=%P%x00%B",
            id,
            "--",
        ],
    )
    .await?;
    let (parents, message) = raw.split_once('\0').ok_or("Git 未返回完整的提交详情。")?;
    let parents: Vec<String> = parents.split_whitespace().map(str::to_owned).collect();
    let mut args = vec![
        "diff-tree",
        "-r",
        "--no-commit-id",
        "--name-status",
        "-z",
        "-M",
    ];
    if let Some(parent) = parents.first() {
        args.push(parent);
    } else {
        args.push("--root");
    }
    args.extend([id, "--"]);
    let diff = git_text(&repo.root, &args).await?;
    Ok(GitCommitDetails {
        message: message.trim_end().into(),
        parents,
        files: changed_files(&diff, &repo.prefix)?,
    })
}

#[tauri::command]
pub async fn development_git_history(
    root: String,
    path: Option<String>,
    offset: usize,
    revision: Option<String>,
) -> Result<Option<GitHistoryPage>, String> {
    let Some(repo) = Repository::find(&root).await? else {
        return Ok(None);
    };
    history(&repo, path.as_deref(), offset, revision.as_deref())
        .await
        .map(Some)
}

#[tauri::command]
pub async fn development_git_commit(root: String, id: String) -> Result<GitCommitDetails, String> {
    let repo = Repository::find(&root)
        .await?
        .ok_or("此目录不在 Git 仓库中。")?;
    commit_details(&repo, &id).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("seamind-git-history-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        async fn run(&self, args: &[&str]) -> String {
            let hooks = format!("core.hooksPath={}", path_text(&self.0.join("unused-hooks")));
            let mut command = vec![
                "-c",
                "user.name=History Fixture",
                "-c",
                "user.email=history@example.test",
                "-c",
                "commit.gpgSign=false",
                "-c",
                "tag.gpgSign=false",
                "-c",
                &hooks,
                "-c",
                "maintenance.auto=false",
            ];
            command.extend_from_slice(args);
            git_text(&self.0, &command).await.unwrap()
        }

        async fn commit(&self, subject: &str) -> String {
            self.run(&["add", "--all"]).await;
            self.run(&["commit", "-m", subject]).await;
            self.run(&["rev-parse", "HEAD"]).await.trim().to_owned()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn maps_merge_tags_path_history_and_renamed_files() {
        let fixture = Fixture::new();
        assert!(Repository::find(&path_text(&fixture.0))
            .await
            .unwrap()
            .is_none());
        fixture.run(&["init", "-b", "main"]).await;
        let repo = Repository::find(&path_text(&fixture.0))
            .await
            .unwrap()
            .unwrap();
        assert!(history(&repo, None, 0, None)
            .await
            .unwrap()
            .commits
            .is_empty());
        let source = fixture.0.join("src");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("[数据].txt"), "initial").unwrap();
        let initial = fixture.commit("初始提交").await;
        fixture.run(&["tag", "-a", "v0.1", "-m", "version"]).await;
        fixture.run(&["checkout", "-b", "feature"]).await;
        fs::write(source.join("支线.txt"), "feature").unwrap();
        let feature = fixture.commit("支线功能").await;
        fixture.run(&["checkout", "main"]).await;
        fs::write(fixture.0.join("README.md"), "main").unwrap();
        let main = fixture.commit("主线功能").await;
        fixture
            .run(&["merge", "--no-ff", "feature", "-m", "合并支线"])
            .await;
        let merged = history(&repo, None, 0, None).await.unwrap();
        assert_eq!(merged.branch.as_deref(), Some("main"));
        assert_eq!(merged.commits[0].parents, [main, feature]);
        let root_commit = merged
            .commits
            .iter()
            .find(|commit| commit.id == initial)
            .unwrap();
        assert_eq!(root_commit.subject, "初始提交");
        assert!(root_commit
            .refs
            .iter()
            .any(|item| item.kind == "tag" && item.name == "v0.1"));
        let prefix = Repository::find(&path_text(&source))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(prefix.prefix, "src/");
        let scoped = history(&prefix, Some("[数据].txt"), 0, None).await.unwrap();
        assert_eq!(scoped.commits.len(), 1);
        assert_eq!(scoped.commits[0].id, initial);
        let merge = commit_details(&repo, &merged.commits[0].id).await.unwrap();
        assert_eq!(merge.files.len(), 1);
        assert_eq!(merge.files[0].path, "src/支线.txt");
        let paged = history(&repo, None, 1, Some(&merged.revision))
            .await
            .unwrap();
        assert_eq!(paged.offset, 1);
        assert_eq!(paged.commits[0].id, merged.commits[1].id);

        fixture
            .run(&["mv", "src/[数据].txt", "src/已迁移.txt"])
            .await;
        let renamed = fixture.commit("移动数据文件").await;
        let details = commit_details(&prefix, &renamed).await.unwrap();
        assert_eq!(details.files[0].status, "R100");
        assert_eq!(
            details.files[0].previous_path.as_deref(),
            Some("src/[数据].txt")
        );
        assert_eq!(details.files[0].project_path.as_deref(), Some("已迁移.txt"));
        let moved = history(&repo, None, 1, Some(&merged.revision))
            .await
            .unwrap();
        assert_eq!(moved.offset, 0);
        assert_eq!(moved.commits[0].id, renamed);
        assert!(history(&prefix, Some("../README.md"), 0, None)
            .await
            .is_err());
        assert!(commit_details(&repo, "HEAD").await.is_err());
    }
}
