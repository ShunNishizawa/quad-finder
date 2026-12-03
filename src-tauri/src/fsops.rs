//! ファイル一覧・ファイル操作まわりのコマンド

use crate::{
    tags::{read_tags, Tag},
    transfer::{rename_exclusive, ItemResult},
};
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};

/// macOSでは「フォルダだが1つのファイルとして扱う」パッケージ
pub(crate) const PACKAGE_EXTS: &[&str] = &[
    "app", "bundle", "framework", "plugin", "kext", "photoslibrary", "musiclibrary", "pkg",
    "mpkg", "xcodeproj", "xcworkspace", "playground", "rtfd", "key", "pages", "numbers",
    "logicx", "band", "fcpbundle", "imovielibrary", "prefpane", "appex", "qlgenerator", "saver",
    "mdimporter", "xpc", "scptd", "workflow", "sparsebundle",
];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_package: bool,
    pub is_symlink: bool,
    pub is_hidden: bool,
    pub size: u64,
    pub modified: Option<f64>,
    pub created: Option<f64>,
    pub ext: String,
    pub tags: Vec<Tag>,
}

fn to_ms(t: std::io::Result<SystemTime>) -> Option<f64> {
    t.ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as f64)
}

#[cfg(target_os = "macos")]
fn has_hidden_flag(meta: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_HIDDEN: u32 = 0x8000;
    meta.st_flags() & UF_HIDDEN != 0
}

#[cfg(not(target_os = "macos"))]
fn has_hidden_flag(_meta: &fs::Metadata) -> bool {
    false
}

pub fn make_entry(path: &Path) -> Option<Entry> {
    let name = path.file_name()?.to_string_lossy().to_string();
    let lmeta = fs::symlink_metadata(path).ok()?;
    let is_symlink = lmeta.file_type().is_symlink();
    let meta = if is_symlink {
        fs::metadata(path).unwrap_or(lmeta)
    } else {
        lmeta
    };
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let raw_dir = meta.is_dir();
    let is_package = raw_dir && PACKAGE_EXTS.contains(&ext.as_str());

    Some(Entry {
        is_hidden: name.starts_with('.') || has_hidden_flag(&meta),
        path: path.to_string_lossy().to_string(),
        name,
        is_dir: raw_dir && !is_package,
        is_package,
        is_symlink,
        size: if raw_dir { 0 } else { meta.len() },
        modified: to_ms(meta.modified()),
        created: to_ms(meta.created()),
        ext,
        tags: read_tags(path),
    })
}

#[tauri::command]
pub async fn list_dir(path: String, show_hidden: bool) -> Result<Vec<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let rd = fs::read_dir(&path).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for de in rd.flatten() {
            if let Some(e) = make_entry(&de.path()) {
                if !show_hidden && e.is_hidden {
                    continue;
                }
                out.push(e);
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn file_info(path: String) -> Result<Entry, String> {
    make_entry(Path::new(&path)).ok_or_else(|| "ファイル情報を取得できません".into())
}

#[tauri::command]
pub async fn count_children(path: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::read_dir(&path)
            .map(|rd| {
                rd.flatten()
                    .filter(|d| !d.file_name().to_string_lossy().starts_with('.'))
                    .count()
            })
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- サイドバー ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loc {
    name: String,
    path: String,
    icon: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarData {
    home: String,
    user_name: String,
    favorites: Vec<Loc>,
    icloud: Option<String>,
    volumes: Vec<Loc>,
}

#[tauri::command]
pub fn sidebar_locations() -> SidebarData {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("/"));
    let user_name = home
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "ホーム".into());

    let mut favorites = Vec::new();
    for (name, p, icon) in [
        ("アプリケーション", PathBuf::from("/Applications"), "apps"),
        ("デスクトップ", home.join("Desktop"), "desktop"),
        ("書類", home.join("Documents"), "doc"),
        ("ダウンロード", home.join("Downloads"), "download"),
        (user_name.as_str(), home.clone(), "home"),
    ] {
        if p.exists() {
            favorites.push(Loc {
                name: name.to_string(),
                path: p.to_string_lossy().to_string(),
                icon: icon.into(),
            });
        }
    }

    let icloud_path = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    let icloud = icloud_path
        .exists()
        .then(|| icloud_path.to_string_lossy().to_string());

    let mut volumes = Vec::new();
    if let Ok(rd) = fs::read_dir("/Volumes") {
        for de in rd.flatten() {
            let name = de.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let p = de.path();
            let is_boot = fs::canonicalize(&p).map(|c| c == Path::new("/")).unwrap_or(false);
            volumes.push(Loc {
                name,
                path: if is_boot { "/".into() } else { p.to_string_lossy().to_string() },
                icon: if is_boot { "disk".into() } else { "external".into() },
            });
        }
    }
    volumes.sort_by_key(|v| v.icon != "disk");

    SidebarData {
        home: home.to_string_lossy().to_string(),
        user_name,
        favorites,
        icloud,
        volumes,
    }
}

// ---------- ファイル操作 ----------

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    Command::new("open")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    Command::new("open")
        .arg("-R")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub(crate) fn relative_path(path: &Path, home: Option<&Path>) -> String {
    if let Some(root) = path.ancestors().find(|dir| dir.join(".git").exists()) {
        let relative = path.strip_prefix(root).expect("ancestor is a path prefix");
        return if relative.as_os_str().is_empty() {
            root.file_name()
                .unwrap_or(root.as_os_str())
                .to_string_lossy()
                .into_owned()
        } else {
            relative.to_string_lossy().into_owned()
        };
    }

    if let Some(relative) = home.and_then(|home| path.strip_prefix(home).ok()) {
        return if relative.as_os_str().is_empty() {
            "~".into()
        } else {
            format!("~/{}", relative.to_string_lossy())
        };
    }

    path.to_string_lossy().into_owned()
}

#[tauri::command]
pub fn repo_relative_paths(paths: Vec<String>) -> Vec<String> {
    let home = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from);
    paths
        .iter()
        .map(|path| relative_path(Path::new(path), home.as_deref()))
        .collect()
}

#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    // GUI起動時は LANG が無く、pbcopy が日本語を UTF-8 として扱わないため明示する
    let mut child = Command::new("pbcopy")
        .env("LANG", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let written = child
        .stdin
        .take()
        .ok_or_else(|| "pbcopy の標準入力を開けません".to_string())
        .and_then(|mut stdin| stdin.write_all(text.as_bytes()).map_err(|e| e.to_string()));
    let status = child.wait().map_err(|e| e.to_string())?;
    written?;
    if !status.success() {
        return Err(format!("pbcopy が失敗しました: {status}"));
    }
    Ok(())
}

/// ゴミ箱へ移動し、復元に必要なパスを項目ごとに返す。
#[tauri::command]
pub async fn move_to_trash(paths: Vec<String>) -> Result<Vec<ItemResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut items: Vec<_> = paths
            .into_iter()
            .map(|from| {
                // リンク先のないシンボリックリンクもゴミ箱に入れられる。
                let error = fs::symlink_metadata(&from)
                    .err()
                    .map(|e| format!("{from}: {e}"));
                ItemResult { from, to: None, error }
            })
            .collect();
        let existing: Vec<_> = items
            .iter()
            .filter(|item| item.error.is_none())
            .map(|item| item.from.as_str())
            .collect();
        if !existing.is_empty() {
            let outcomes = trash_items(&existing);
            for (item, outcome) in items
                .iter_mut()
                .filter(|item| item.error.is_none())
                .zip(outcomes)
            {
                match outcome {
                    Ok(to) => item.to = to,
                    Err(e) => item.error = Some(format!("{}: {e}", item.from)),
                }
            }
        }
        items
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn trash_items(paths: &[&str]) -> Vec<Result<Option<String>, String>> {
    // NSFileManager の trashItemAtURL では一部の macOS で Finder の「戻す」が出ない。
    // Finder にまとめて削除を任せ、delete が返す項目から衝突回避後の URL を読み取る。
    let script = r#"
on run argv
    set originalItems to {}
    repeat with originalPath in argv
        set end of originalItems to POSIX file (contents of originalPath)
    end repeat

    set itemURLs to {}
    tell application "/System/Library/CoreServices/Finder.app"
        set trashedItems to delete originalItems
        if class of trashedItems is not list then set trashedItems to {trashedItems}
        repeat with trashedItem in trashedItems
            try
                set end of itemURLs to (get URL of (contents of trashedItem))
            on error
                set end of itemURLs to "missing"
            end try
        end repeat
    end tell
    -- URL 内の改行はパーセントエンコードされているので、LF で区切る。
    set AppleScript's text item delimiters to linefeed
    return itemURLs as text
end run
"#;
    let output = Command::new("/usr/bin/osascript")
        .args(["-e", script, "--"])
        .args(paths)
        .output();
    let outcomes = match output {
        Ok(output) if output.status.success() => parse_trashed_urls(&output.stdout, paths.len())
            .map(|items| items.into_iter().map(|item| item.map(Some)).collect()),
        Ok(output) => {
            let error = String::from_utf8_lossy(&output.stderr);
            // Apple Events を拒否された場合、Finder はまだ項目を移動していない。
            if error.trim_end().ends_with("(-1743)") {
                return paths
                    .iter()
                    .map(|path| trash_item_with_file_manager(path))
                    .collect();
            }
            Err(error.trim().to_owned())
        }
        Err(e) => Err(e.to_string()),
    };
    outcomes.unwrap_or_else(|error| vec![Err(error); paths.len()])
}

#[cfg(target_os = "macos")]
fn parse_trashed_urls(output: &[u8], expected: usize) -> Result<Vec<Result<String, String>>, String> {
    use objc2::rc::autoreleasepool;
    use objc2_foundation::{NSString, NSURL};

    let urls: Vec<_> = std::str::from_utf8(output)
        .map_err(|e| e.to_string())?
        .lines()
        .collect();
    if urls.len() != expected {
        // どの項目の URL が欠けたか分からないので、別項目に誤って対応付けない。
        return Err(format!(
            "ゴミ箱内のパスを対応付けられませんでした（{} 件中 {} 件の URL が返されました）",
            expected,
            urls.len()
        ));
    }

    Ok(autoreleasepool(|_| {
        urls.into_iter()
            .map(|url| {
                NSURL::URLWithString(&NSString::from_str(url))
                    .filter(|url| url.isFileURL())
                    .and_then(|url| url.path())
                    .map(|path| path.to_string())
                    .filter(|path| path.starts_with('/'))
                    .ok_or_else(|| "ゴミ箱内のパスを記録できませんでした".into())
            })
            .collect()
    }))
}

#[cfg(target_os = "macos")]
fn trash_item_with_file_manager(path: &str) -> Result<Option<String>, String> {
    use objc2::rc::autoreleasepool;
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    autoreleasepool(|_| {
        let source = NSURL::fileURLWithPath(&NSString::from_str(path));
        let mut target = None;
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&source, Some(&mut target))
            .map_err(|e| e.localizedDescription().to_string())?;
        target
            .and_then(|url| url.path())
            .map(|path| Some(path.to_string()))
            .ok_or_else(|| "ゴミ箱に移動しましたが、ゴミ箱内のパスを記録できませんでした".into())
    })
}

#[cfg(not(target_os = "macos"))]
fn trash_items(paths: &[&str]) -> Vec<Result<Option<String>, String>> {
    paths
        .iter()
        .map(|path| trash::delete(path).map(|()| None).map_err(|e| e.to_string()))
        .collect()
}

/// 同名がある場合は「名前 2.ext」「名前 3.ext」…にする（Finderと同じ規則）
pub(crate) fn unique_dest(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if first.symlink_metadata().is_err() {
        return first;
    }
    let p = Path::new(name);
    let (stem, ext) = match (p.file_stem(), p.extension()) {
        (Some(s), Some(e)) if !name.starts_with('.') => (
            s.to_string_lossy().to_string(),
            format!(".{}", e.to_string_lossy()),
        ),
        _ => (name.to_string(), String::new()),
    };
    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|c| c.symlink_metadata().is_err())
        .unwrap()
}

#[tauri::command]
pub fn create_folder(dir: String) -> Result<String, String> {
    let dst = unique_dest(Path::new(&dir), "名称未設定フォルダ");
    fs::create_dir(&dst).map_err(|e| e.to_string())?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
pub fn rename_item(
    path: String,
    new_name: String,
    preserve_whitespace: Option<bool>,
) -> Result<String, String> {
    let new_name = if preserve_whitespace == Some(true) {
        new_name.as_str()
    } else {
        new_name.trim()
    };
    if new_name.is_empty() || matches!(new_name, "." | "..") || new_name.contains('/') {
        return Err("その名前は使用できません".into());
    }
    let src = PathBuf::from(&path);
    let dst = src.with_file_name(new_name);
    if dst == src {
        return Ok(path);
    }
    match rename_exclusive(&src, &dst) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            if !is_case_change_of_same_item(&src, &dst) {
                return Err(format!("「{new_name}」という名前はすでに使用されています"));
            }
            fs::rename(&src, &dst).map_err(|e| e.to_string())?;
        }
        Err(e) => return Err(e.to_string()),
    }
    Ok(dst.to_string_lossy().to_string())
}

#[cfg(unix)]
fn is_case_change_of_same_item(src: &Path, dst: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    if src.to_string_lossy().to_lowercase() != dst.to_string_lossy().to_lowercase() {
        return false;
    }
    match (src.symlink_metadata(), dst.symlink_metadata()) {
        (Ok(a), Ok(b)) => (a.dev(), a.ino()) == (b.dev(), b.ino()),
        _ => false,
    }
}

#[cfg(not(unix))]
fn is_case_change_of_same_item(_src: &Path, _dst: &Path) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_finder_trash_urls_in_order() {
        let output = b"file:///Users/alice/.Trash/%E6%9B%B8%E9%A1%9E%20%232.txt\nfile:///Volumes/USB/.Trashes/501/line%0Abreak.txt\n";
        assert_eq!(
            parse_trashed_urls(output, 2),
            Ok(vec![
                Ok("/Users/alice/.Trash/書類 #2.txt".into()),
                Ok("/Volumes/USB/.Trashes/501/line\nbreak.txt".into()),
            ])
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_a_single_finder_trash_url() {
        assert_eq!(
            parse_trashed_urls(b"file:///Users/alice/.Trash/file.txt\n", 1),
            Ok(vec![Ok("/Users/alice/.Trash/file.txt".into())])
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn rejects_missing_or_extra_finder_trash_urls() {
        let output = b"file:///Users/alice/.Trash/file.txt\n";
        assert!(parse_trashed_urls(output, 2).is_err());
        assert!(parse_trashed_urls(output, 0).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reports_an_invalid_trash_url_for_its_item_only() {
        let output = b"file:///Users/alice/.Trash/first\nmissing\nfile:///Users/alice/.Trash/third\n";
        let results = parse_trashed_urls(output, 3).unwrap();
        assert_eq!(results.len(), 3);
        assert_eq!(results[0], Ok("/Users/alice/.Trash/first".into()));
        assert!(results[1].is_err());
        assert_eq!(results[2], Ok("/Users/alice/.Trash/third".into()));
    }

    #[test]
    fn relative_path_uses_nearest_repo_then_home() {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "quadfinder-relative-path-{}-{timestamp}",
            std::process::id()
        ));
        fs::create_dir(&dir).unwrap();
        let repo = dir.join("repo");
        let sub = repo.join("sub");
        let home = dir.join("home");
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join(".git"), "gitdir: ../.git/modules/sub\n").unwrap();
        fs::create_dir(&home).unwrap();

        let outside = dir.join("outside/x");
        let cases = [
            (repo.join("src/a.ts"), "src/a.ts".to_owned()),
            (sub.join("lib/b.ts"), "lib/b.ts".to_owned()),
            (repo, "repo".to_owned()),
            (sub, "sub".to_owned()),
            (home.join("x/y"), "~/x/y".to_owned()),
            (home.clone(), "~".to_owned()),
            (outside.clone(), outside.to_string_lossy().into_owned()),
        ];
        let actual = cases.each_ref().map(|(path, _)| relative_path(path, Some(&home)));
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(actual, cases.map(|(_, expected)| expected));
    }
}
