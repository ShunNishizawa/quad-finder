#[cfg(any(target_os = "macos", test))]
use std::collections::HashSet;
#[cfg(target_os = "macos")]
use std::{path::Path, process::Command};

#[cfg(target_os = "macos")]
use objc2::MainThreadMarker;
#[cfg(target_os = "macos")]
use objc2_app_kit::NSWorkspace;
#[cfg(target_os = "macos")]
use objc2_foundation::{NSFileManager, NSString, NSURL};

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppInfo {
    name: String,
    path: String,
    is_default: bool,
}

#[cfg(any(target_os = "macos", test))]
fn order_apps(mut apps: Vec<AppInfo>, default: Option<AppInfo>) -> Vec<AppInfo> {
    apps.sort_by_cached_key(|app| (app.name.to_lowercase(), app.path.clone()));
    let mut seen = HashSet::new();
    default
        .map(|app| AppInfo {
            is_default: true,
            ..app
        })
        .into_iter()
        .chain(apps)
        .filter(|app| seen.insert(app.path.clone()))
        .collect()
}

#[cfg(target_os = "macos")]
fn app_info(url: &NSURL, files: &NSFileManager) -> Option<AppInfo> {
    let path = url.path()?;
    let name = files.displayNameAtPath(&path).to_string();
    let name = match name.rsplit_once('.') {
        Some((stem, ext)) if ext.eq_ignore_ascii_case("app") => stem.to_owned(),
        _ => name,
    };
    Some(AppInfo {
        name,
        path: path.to_string(),
        is_default: false,
    })
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn apps_for_path(path: String) -> Result<Vec<AppInfo>, String> {
    // 同期 IPC は WebKit のメインスレッドで実行される。
    let _main_thread =
        MainThreadMarker::new().ok_or("メインスレッドでアプリケーションの候補を取得できません")?;
    let workspace = NSWorkspace::sharedWorkspace();
    let files = NSFileManager::defaultManager();
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
    let default = workspace
        .URLForApplicationToOpenURL(&url)
        .and_then(|app| app_info(&app, &files));
    let candidates = workspace.URLsForApplicationsToOpenURL(&url);
    let apps = candidates
        .iter()
        .filter_map(|app| app_info(&app, &files))
        .collect();
    Ok(order_apps(apps, default))
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn installed_apps(bundle_ids: Vec<String>) -> Result<Vec<AppInfo>, String> {
    let _main_thread = MainThreadMarker::new()
        .ok_or("メインスレッドでインストール済みのアプリケーションを取得できません")?;
    let workspace = NSWorkspace::sharedWorkspace();
    let files = NSFileManager::defaultManager();
    let mut seen = HashSet::new();
    Ok(bundle_ids
        .iter()
        .filter_map(|id| workspace.URLForApplicationWithBundleIdentifier(&NSString::from_str(id)))
        .filter_map(|url| app_info(&url, &files))
        .filter(|app| Path::new(&app.path).is_dir() && seen.insert(app.path.clone()))
        .collect())
}

/// アプリが移動・削除されていた場合は false を返す。
#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn open_with(paths: Vec<String>, app: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if paths.is_empty() || paths.iter().any(|path| !Path::new(path).is_absolute()) {
            return Err("開く項目の絶対パスが必要です".into());
        }
        let app_path = Path::new(&app);
        if !app_path.is_absolute() || !app_path.is_dir() {
            return Ok(false);
        }
        let output = Command::new("/usr/bin/open")
            .arg("-a")
            .arg(app_path)
            .args(paths)
            .output()
            .map_err(|error| error.to_string())?;
        if output.status.success() {
            Ok(true)
        } else if !app_path.is_dir() {
            Ok(false)
        } else {
            let error = String::from_utf8_lossy(&output.stderr);
            Err(format!(
                "アプリケーションで開けませんでした: {}",
                error.trim()
            ))
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn apps_for_path(path: String) -> Vec<AppInfo> {
    let _ = path;
    Vec::new()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn installed_apps(bundle_ids: Vec<String>) -> Vec<AppInfo> {
    let _ = bundle_ids;
    Vec::new()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn open_with(paths: Vec<String>, app: String) -> Result<bool, String> {
    let _ = (paths, app);
    Err("このアプリケーションで開く機能は macOS 専用です".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, path: &str) -> AppInfo {
        AppInfo {
            name: name.into(),
            path: path.into(),
            is_default: false,
        }
    }

    #[test]
    fn orders_by_name_ignoring_case_and_deduplicates_paths() {
        let a = || app("alpha", "/Apps/Alpha.app");
        let b = || app("Beta", "/Apps/Beta.app");
        let other_b = || app("Beta", "/Other/Beta.app");
        assert_eq!(
            order_apps(vec![other_b(), b(), a(), b()], None),
            vec![a(), b(), other_b()]
        );
    }

    #[test]
    fn puts_the_default_first_even_when_the_candidates_omit_it() {
        let a = || app("Alpha", "/Apps/Alpha.app");
        let z = || app("Zulu", "/Apps/Zulu.app");
        let expected = || {
            vec![
                AppInfo {
                    is_default: true,
                    ..z()
                },
                a(),
            ]
        };
        assert_eq!(order_apps(vec![a()], Some(z())), expected());
        assert_eq!(order_apps(vec![a(), z(), z()], Some(z())), expected());
    }
}
