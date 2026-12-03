//! ファイル一覧・ファイル操作まわりのコマンド

use crate::tags::{read_tags, Tag};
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

/// ゴミ箱へ移動（macOSではFinder経由なので「戻す」が使える）
#[tauri::command]
pub async fn move_to_trash(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || trash::delete_all(&paths).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// 同名がある場合は「名前 2.ext」「名前 3.ext」…にする（Finderと同じ規則）
fn unique_dest(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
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
        .find(|c| !c.exists())
        .unwrap()
}

fn copy_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(src)?;
    if meta.file_type().is_symlink() {
        let target = fs::read_link(src)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, dst)?;
        #[cfg(not(unix))]
        let _ = target;
    } else if meta.is_dir() {
        fs::create_dir(dst)?;
        for de in fs::read_dir(src)? {
            let de = de?;
            copy_recursive(&de.path(), &dst.join(de.file_name()))?;
        }
    } else {
        // macOSのfs::copyは拡張属性（タグ等）も保持する
        fs::copy(src, dst)?;
    }
    Ok(())
}

fn check_not_into_self(src: &Path, dest_dir: &Path) -> Result<(), String> {
    if dest_dir.starts_with(src) {
        return Err(format!(
            "「{}」をそれ自身の中にコピー・移動することはできません",
            src.display()
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn copy_items(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dest_dir = PathBuf::from(dest_dir);
        let mut created = Vec::new();
        for s in sources {
            let src = PathBuf::from(&s);
            check_not_into_self(&src, &dest_dir)?;
            let name = src.file_name().ok_or("不正なパスです")?.to_string_lossy().to_string();
            let dst = unique_dest(&dest_dir, &name);
            copy_recursive(&src, &dst).map_err(|e| format!("{}: {e}", src.display()))?;
            created.push(dst.to_string_lossy().to_string());
        }
        Ok(created)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn move_items(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dest_dir = PathBuf::from(dest_dir);
        let mut moved = Vec::new();
        for s in sources {
            let src = PathBuf::from(&s);
            if src.parent() == Some(dest_dir.as_path()) {
                continue; // 同じ場所への移動は何もしない
            }
            check_not_into_self(&src, &dest_dir)?;
            let name = src.file_name().ok_or("不正なパスです")?.to_string_lossy().to_string();
            let dst = unique_dest(&dest_dir, &name);
            if let Err(e) = fs::rename(&src, &dst) {
                // 別ボリューム間 (EXDEV) はコピーして削除
                if e.raw_os_error() == Some(18) {
                    copy_recursive(&src, &dst).map_err(|e| e.to_string())?;
                    if src.is_dir() {
                        fs::remove_dir_all(&src).map_err(|e| e.to_string())?;
                    } else {
                        fs::remove_file(&src).map_err(|e| e.to_string())?;
                    }
                } else {
                    return Err(format!("{}: {e}", src.display()));
                }
            }
            moved.push(dst.to_string_lossy().to_string());
        }
        Ok(moved)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn create_folder(dir: String) -> Result<String, String> {
    let dst = unique_dest(Path::new(&dir), "名称未設定フォルダ");
    fs::create_dir(&dst).map_err(|e| e.to_string())?;
    Ok(dst.to_string_lossy().to_string())
}

#[tauri::command]
pub fn rename_item(path: String, new_name: String) -> Result<String, String> {
    let new_name = new_name.trim();
    if new_name.is_empty() || new_name.contains('/') {
        return Err("その名前は使用できません".into());
    }
    let src = PathBuf::from(&path);
    let dst = src.with_file_name(new_name);
    if dst == src {
        return Ok(path);
    }
    // 大文字・小文字だけの変更は許可（APFSは通常 大小を区別しない）
    let case_only = dst.to_string_lossy().to_lowercase() == src.to_string_lossy().to_lowercase();
    if dst.exists() && !case_only {
        return Err(format!("「{new_name}」という名前はすでに使用されています"));
    }
    fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    Ok(dst.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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
