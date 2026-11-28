//! プレビュー関連：テキスト読み込み、Quick Lookサムネイル、Quick Lookパネル

use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::Read,
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextPreview {
    text: String,
    truncated: bool,
    binary: bool,
}

/// 先頭 max_bytes だけ読む（巨大ファイル対策）
#[tauri::command]
pub async fn read_text(path: String, max_bytes: usize) -> Result<TextPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let f = fs::File::open(&path).map_err(|e| e.to_string())?;
        let mut buf = Vec::new();
        f.take(max_bytes as u64 + 1)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        let truncated = buf.len() > max_bytes;
        buf.truncate(max_bytes);
        let binary = buf.iter().take(8192).any(|&b| b == 0);
        Ok(TextPreview {
            text: if binary {
                String::new()
            } else {
                String::from_utf8_lossy(&buf).into_owned()
            },
            truncated,
            binary,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Quick Lookでサムネイル画像を生成し、キャッシュしたPNGのパスを返す。
/// Office / Keynote / Pages など、macOSがプレビューできる形式ならほぼ対応。
#[tauri::command]
pub async fn thumbnail(app: AppHandle, path: String, size: u32) -> Result<Option<String>, String> {
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("thumbs");
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut h = DefaultHasher::new();
        (&path, mtime, size).hash(&mut h);
        let key = format!("{:016x}", h.finish());
        let out = cache.join(format!("{key}.png"));
        if out.exists() {
            return Ok(Some(out.to_string_lossy().to_string()));
        }

        #[cfg(target_os = "macos")]
        {
            let tmp = cache.join(&key);
            fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
            let _ = Command::new("qlmanage")
                .args(["-t", "-s", &size.to_string(), "-o"])
                .arg(&tmp)
                .arg(&path)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            if let Ok(rd) = fs::read_dir(&tmp) {
                if let Some(png) = rd
                    .flatten()
                    .map(|d| d.path())
                    .find(|p| p.extension().map(|e| e == "png").unwrap_or(false))
                {
                    let _ = fs::rename(&png, &out);
                }
            }
            let _ = fs::remove_dir_all(&tmp);
        }

        Ok(out.exists().then(|| out.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Default)]
pub struct QuickLookState(Mutex<Option<(String, Child)>>);

/// スペースキー用：Quick Lookを開く。同じファイルで開いていれば閉じる（Finderと同じトグル動作）。
/// 戻り値: 開いたら true / 閉じたら false
#[tauri::command]
pub fn quick_look(path: String, state: State<'_, QuickLookState>) -> Result<bool, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some((current, mut child)) = guard.take() {
        let running = matches!(child.try_wait(), Ok(None));
        let _ = child.kill();
        let _ = child.wait();
        if running && current == path {
            return Ok(false);
        }
    }
    if !cfg!(target_os = "macos") {
        return Err("Quick LookはmacOSでのみ使用できます".into());
    }
    let child = Command::new("qlmanage")
        .arg("-p")
        .arg(&path)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    *guard = Some((path, child));
    Ok(true)
}
