use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{mpsc, Arc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};

const CACHE_TTL: Duration = Duration::from_secs(1);
const GIT_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum GitState {
    Modified,
    Added,
    Renamed,
    Deleted,
    Untracked,
    Conflicted,
    Ignored,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
struct BranchInfo {
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
}

#[derive(Serialize)]
pub struct GitDirStatus {
    root: PathBuf,
    #[serde(flatten)]
    branch: BranchInfo,
    entries: HashMap<String, GitState>,
}

fn parse_branch(header: &str) -> BranchInfo {
    let mut info = BranchInfo::default();
    if header.is_empty() || header == "HEAD (no branch)" {
        return info;
    }
    if let Some(branch) = header
        .strip_prefix("No commits yet on ")
        .or_else(|| header.strip_prefix("Initial commit on "))
    {
        info.branch = Some(branch.into());
        return info;
    }
    let Some((branch, tracking)) = header.split_once("...") else {
        info.branch = Some(header.into());
        return info;
    };
    info.branch = Some(branch.into());
    let (upstream, counts) = tracking.split_once(" [").unwrap_or((tracking, ""));
    info.upstream = Some(upstream.into());
    for count in counts.trim_end_matches(']').split(", ") {
        if let Some(value) = count.strip_prefix("ahead ") {
            info.ahead = value.parse().unwrap_or(0);
        } else if let Some(value) = count.strip_prefix("behind ") {
            info.behind = value.parse().unwrap_or(0);
        }
    }
    info
}

fn parse_porcelain(bytes: &[u8]) -> (BranchInfo, Vec<(String, GitState)>) {
    use GitState::*;

    let mut branch = BranchInfo::default();
    let mut entries = Vec::new();
    let mut records = bytes.split(|byte| *byte == 0);
    while let Some(record) = records.next() {
        if let Some(header) = record.strip_prefix(b"## ") {
            branch = parse_branch(&String::from_utf8_lossy(header));
            continue;
        }
        let [x, y, b' ', path @ ..] = record else {
            continue;
        };
        let xy = [*x, *y];
        if xy.contains(&b'R') || xy.contains(&b'C') {
            // In -z output the destination comes first, then the original path.
            records.next();
        }
        let state = match &xy {
            b"??" => Untracked,
            b"!!" => Ignored,
            b"AA" | b"DD" => Conflicted,
            _ if xy.contains(&b'U') => Conflicted,
            _ if xy.contains(&b'R') => Renamed,
            _ if xy.contains(&b'A') => Added,
            _ if xy.contains(&b'D') => Deleted,
            _ => Modified,
        };
        if !path.is_empty() {
            entries.push((String::from_utf8_lossy(path).into_owned(), state));
        }
    }
    (branch, entries)
}

struct DirEntries<'a> {
    changes: &'a [(String, GitState)],
    // Git collapses untracked and ignored directories. The caller supplies
    // their actual child names when showing a directory inside one of them.
    children: &'a [String],
}

fn inherited_state(dir: &Path, changes: &[(String, GitState)]) -> Option<GitState> {
    let mut inherited = None;
    for (path, state) in changes {
        if let Some(folder) = path.strip_suffix('/') {
            if dir.starts_with(folder) {
                match state {
                    GitState::Ignored => return Some(GitState::Ignored),
                    GitState::Untracked => inherited = Some(GitState::Untracked),
                    _ => {}
                }
            }
        }
    }
    inherited
}

fn summarize_for_dir(
    root: &Path,
    dir: &Path,
    entries: DirEntries<'_>,
) -> HashMap<String, GitState> {
    use GitState::*;

    let Ok(relative_dir) = dir.strip_prefix(root) else {
        return HashMap::new();
    };
    let inherited = inherited_state(relative_dir, entries.changes);
    let mut direct: HashMap<_, _> = entries
        .children
        .iter()
        .cloned()
        .filter_map(|name| inherited.map(|state| (name, state)))
        .collect();
    if inherited == Some(Ignored) {
        return direct;
    }

    let mut folders = HashMap::new();
    for (path, state) in entries.changes {
        let Ok(within_dir) = Path::new(path).strip_prefix(relative_dir) else {
            continue;
        };
        let mut parts = within_dir.iter();
        let Some(name) = parts.next() else { continue };
        let name = name.to_string_lossy().into_owned();
        if parts.next().is_none() {
            direct.insert(name, *state);
            continue;
        }
        let state = match state {
            Ignored => continue,
            Modified | Renamed | Deleted => Modified,
            _ => *state,
        };
        folders
            .entry(name)
            .and_modify(|previous| {
                if *previous == Conflicted || state == Conflicted {
                    *previous = Conflicted;
                } else if *previous != state {
                    *previous = Modified;
                }
            })
            .or_insert(state);
    }
    folders.extend(direct);
    folders
}

fn find_git() -> PathBuf {
    for path in [
        "/opt/homebrew/bin/git",
        "/usr/local/bin/git",
        "/usr/bin/git",
    ] {
        if Path::new(path).is_file() {
            return PathBuf::from(path);
        }
    }
    PathBuf::from("git")
}

fn read_pipe(mut pipe: impl Read + Send + 'static) -> mpsc::Receiver<io::Result<Vec<u8>>> {
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe.read_to_end(&mut bytes).map(|_| bytes);
        let _ = send.send(result);
    });
    receive
}

fn run_git(git: &Path, dir: &Path, args: &[&str]) -> Result<Output, String> {
    let mut child = Command::new(git)
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let deadline = Instant::now() + GIT_TIMEOUT;
    // Drain both pipes while Git runs so a large status cannot block on writes.
    let stdout = read_pipe(child.stdout.take().expect("piped stdout"));
    let stderr = read_pipe(child.stderr.take().expect("piped stderr"));
    let timeout = || format!("git {} が5秒以内に完了しませんでした", args[0]);
    let status = loop {
        let error = match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(10));
                continue;
            }
            Ok(None) => timeout(),
            Err(e) => e.to_string(),
        };
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    };
    let read_output = |pipe: mpsc::Receiver<io::Result<Vec<u8>>>| {
        pipe.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|err| match err {
                mpsc::RecvTimeoutError::Timeout => timeout(),
                mpsc::RecvTimeoutError::Disconnected => err.to_string(),
            })?
            .map_err(|e| e.to_string())
    };
    Ok(Output {
        status,
        stdout: read_output(stdout)?,
        stderr: read_output(stderr)?,
    })
}

struct RepoStatus {
    branch: BranchInfo,
    changes: Vec<(String, GitState)>,
}

struct CachedStatus {
    finished: Instant,
    result: Result<Arc<RepoStatus>, String>,
}

type CacheSlot = Arc<Mutex<Option<CachedStatus>>>;
static STATUS_CACHE: OnceLock<Mutex<HashMap<PathBuf, CacheSlot>>> = OnceLock::new();

fn cached_status(git: &Path, root: &Path) -> Result<Arc<RepoStatus>, String> {
    let slot = {
        let mut cache = STATUS_CACHE
            .get_or_init(Mutex::default)
            .lock()
            .map_err(|e| e.to_string())?;
        cache.retain(|_, slot| {
            Arc::strong_count(slot) > 1
                || slot.lock().is_ok_and(|cached| {
                    cached
                        .as_ref()
                        .is_some_and(|cached| cached.finished.elapsed() < CACHE_TTL)
                })
        });
        cache.entry(root.to_owned()).or_default().clone()
    };
    let mut slot = slot.lock().map_err(|e| e.to_string())?;
    if let Some(cached) = slot
        .as_ref()
        .filter(|cached| cached.finished.elapsed() < CACHE_TTL)
    {
        return cached.result.clone();
    }
    let result = run_git(
        git,
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "-b",
            "--ignored=matching",
            "--untracked-files=normal",
        ],
    )
    .and_then(|out| {
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).into_owned());
        }
        let (branch, changes) = parse_porcelain(&out.stdout);
        Ok(Arc::new(RepoStatus { branch, changes }))
    });
    *slot = Some(CachedStatus {
        finished: Instant::now(),
        result: result.clone(),
    });
    result
}

fn status_for_dir(dir: &Path) -> Result<Option<GitDirStatus>, String> {
    let git = find_git();
    let out = run_git(&git, dir, &["rev-parse", "--show-toplevel"])?;
    if !out.status.success() {
        let error = String::from_utf8_lossy(&out.stderr);
        if error.contains("not a git repository") || error.contains("must be run in a work tree") {
            return Ok(None);
        }
        return Err(error.into_owned());
    }
    let root = std::str::from_utf8(&out.stdout).map_err(|e| e.to_string())?;
    let root =
        fs::canonicalize(root.strip_suffix('\n').unwrap_or(root)).map_err(|e| e.to_string())?;
    let dir = fs::canonicalize(dir).map_err(|e| e.to_string())?;
    let status = cached_status(&git, &root)?;
    let mut children = Vec::new();
    if dir
        .strip_prefix(&root)
        .is_ok_and(|relative| inherited_state(relative, &status.changes).is_some())
    {
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let name = entry.map_err(|e| e.to_string())?.file_name();
            children.push(name.to_string_lossy().into_owned());
        }
    }
    let entries = summarize_for_dir(
        &root,
        &dir,
        DirEntries {
            changes: &status.changes,
            children: &children,
        },
    );
    Ok(Some(GitDirStatus {
        root,
        branch: status.branch.clone(),
        entries,
    }))
}

#[tauri::command]
pub async fn git_status(dir: String) -> Result<Option<GitDirStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || status_for_dir(Path::new(&dir)))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };
    use GitState::*;

    #[test]
    fn parses_nul_paths_and_xy_in_priority_order() {
        let bytes = b" M space name\0M  line\nbreak\0AD added\0 D deleted\0?? new\0!! ignored/\0UU conflict\0AA both-added\0DD both-deleted\0UD ours\0 T type-change\0";
        let (_, entries) = parse_porcelain(bytes);
        assert_eq!(
            entries,
            changes(&[
                ("space name", Modified),
                ("line\nbreak", Modified),
                ("added", Added),
                ("deleted", Deleted),
                ("new", Untracked),
                ("ignored/", Ignored),
                ("conflict", Conflicted),
                ("both-added", Conflicted),
                ("both-deleted", Conflicted),
                ("ours", Conflicted),
                ("type-change", Modified),
            ])
        );
    }

    #[test]
    fn consumes_rename_source_and_handles_the_next_entry() {
        let (_, entries) =
            parse_porcelain(b"RD new dir/file\0?? old name\0 R another\0original\0?? actual new\0");
        assert_eq!(
            entries,
            changes(&[
                ("new dir/file", Renamed),
                ("another", Renamed),
                ("actual new", Untracked)
            ])
        );
    }

    #[test]
    fn parses_tracking_branch_and_divergence() {
        for (counts, ahead, behind) in [
            ("", 0, 0),
            (" [ahead 3]", 3, 0),
            (" [behind 2]", 0, 2),
            (" [ahead 1, behind 2]", 1, 2),
        ] {
            let bytes = format!("## feature/x...origin/feature/x{counts}\0");
            assert_eq!(
                parse_porcelain(bytes.as_bytes()).0,
                BranchInfo {
                    branch: Some("feature/x".into()),
                    upstream: Some("origin/feature/x".into()),
                    ahead,
                    behind,
                }
            );
        }
    }

    #[test]
    fn parses_local_unborn_detached_and_empty_status() {
        let main = BranchInfo {
            branch: Some("main".into()),
            ..BranchInfo::default()
        };
        assert_eq!(parse_porcelain(b"## main\0"), (main.clone(), vec![]));
        assert_eq!(parse_porcelain(b"## No commits yet on main\0").0, main);
        assert_eq!(
            parse_porcelain(b"## HEAD (no branch)\0"),
            (BranchInfo::default(), vec![])
        );
        assert_eq!(parse_porcelain(b""), (BranchInfo::default(), vec![]));
    }

    fn changes(entries: &[(&str, GitState)]) -> Vec<(String, GitState)> {
        entries
            .iter()
            .map(|(path, state)| ((*path).into(), *state))
            .collect()
    }

    fn summary(
        dir: &str,
        status: &[(&str, GitState)],
        children: &[&str],
    ) -> HashMap<String, GitState> {
        summarize_for_dir(
            Path::new("/repo"),
            Path::new(dir),
            DirEntries {
                changes: &changes(status),
                children: &children
                    .iter()
                    .map(|name| (*name).into())
                    .collect::<Vec<_>>(),
            },
        )
    }

    #[test]
    fn preserves_direct_entries_at_root_and_in_subfolders() {
        let status = [
            ("root", Deleted),
            ("sub/file", Renamed),
            ("sub/child/other", Modified),
            ("subset/unrelated", Added),
        ];
        assert_eq!(
            summary("/repo", &status, &[]),
            HashMap::from([
                ("root".into(), Deleted),
                ("sub".into(), Modified),
                ("subset".into(), Added),
            ])
        );
        assert_eq!(
            summary("/repo/sub", &status, &[]),
            HashMap::from([("file".into(), Renamed), ("child".into(), Modified),])
        );
        assert_eq!(summary("/repo-other", &status, &[]), HashMap::new());
    }

    #[test]
    fn aggregates_changed_folders_with_conflicts_first_and_excludes_ignored_descendants() {
        let status = [
            ("conflict/new", Added),
            ("conflict/sub/lost", Deleted),
            ("conflict/sub/both", Conflicted),
            ("tracked/renamed", Renamed),
            ("tracked/new", Untracked),
            ("mixed/added", Added),
            ("mixed/new", Untracked),
            ("staged/file", Added),
            ("staged/nested/other", Added),
            ("new/file", Untracked),
            ("new/dir/", Untracked),
            ("new/ignored", Ignored),
            ("clean/ignored/", Ignored),
        ];
        assert_eq!(
            summary("/repo", &status, &[]),
            HashMap::from([
                ("conflict".into(), Conflicted),
                ("tracked".into(), Modified),
                ("mixed".into(), Modified),
                ("staged".into(), Added),
                ("new".into(), Untracked),
            ])
        );
        assert_eq!(
            summary("/repo/clean", &status, &[]),
            HashMap::from([("ignored".into(), Ignored)])
        );
    }

    #[test]
    fn applies_collapsed_directory_status_to_each_child_at_any_depth() {
        let status = [
            ("new/", Untracked),
            ("ignored/", Ignored),
            ("private", Ignored),
        ];
        assert_eq!(
            summary("/repo", &status, &[]),
            HashMap::from([
                ("new".into(), Untracked),
                ("ignored".into(), Ignored),
                ("private".into(), Ignored),
            ])
        );
        for (dir, state) in [
            ("/repo/new", Untracked),
            ("/repo/new/nested", Untracked),
            ("/repo/ignored", Ignored),
            ("/repo/ignored/nested", Ignored),
        ] {
            assert_eq!(
                summary(dir, &status, &["file", "subfolder"]),
                HashMap::from([("file".into(), state), ("subfolder".into(), state),])
            );
        }
        for dir in ["/repo/newer", "/repo/private"] {
            assert!(summary(dir, &status, &["file"]).is_empty());
        }
    }

    #[test]
    fn reads_status_from_a_real_git_repository() {
        let git = find_git();
        if !Command::new(&git)
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success())
        {
            return;
        }

        struct TestDir(PathBuf);
        impl Drop for TestDir {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("quadfinder-git-{}-{unique}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let tmp = TestDir(fs::canonicalize(path).unwrap());
        let repo = tmp.0.join("repo");
        fs::create_dir(&repo).unwrap();
        assert!(status_for_dir(&tmp.0).unwrap().is_none());
        let run = |args: &[&str]| {
            let out = Command::new(&git)
                .arg("-C")
                .arg(&repo)
                .args(args)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
        };
        run(&["-c", "init.defaultBranch=main", "init", "--template="]);
        fs::write(repo.join(".gitignore"), "ignored/\n").unwrap();
        run(&["add", ".gitignore"]);
        for dir in ["ignored", "new/nested"] {
            fs::create_dir_all(repo.join(dir)).unwrap();
            fs::write(repo.join(dir).join("file with spaces"), "hello").unwrap();
        }

        thread::scope(|scope| {
            let first = scope.spawn(|| cached_status(&git, &repo).unwrap());
            let second = scope.spawn(|| cached_status(&git, &repo).unwrap());
            assert!(Arc::ptr_eq(&first.join().unwrap(), &second.join().unwrap()));
        });

        let status = status_for_dir(&repo).unwrap().expect("Git repository");
        assert_eq!(status.root, repo);
        assert_eq!(status.branch.branch.as_deref(), Some("main"));
        assert_eq!(status.entries.get(".gitignore"), Some(&Added));
        assert_eq!(status.entries.get("ignored"), Some(&Ignored));
        assert_eq!(status.entries.get("new"), Some(&Untracked));
        for (dir, state) in [("ignored", Ignored), ("new/nested", Untracked)] {
            let status = status_for_dir(&repo.join(dir))
                .unwrap()
                .expect("Git subfolder");
            assert_eq!(
                status.entries,
                HashMap::from([("file with spaces".into(), state)])
            );
        }
    }
}
