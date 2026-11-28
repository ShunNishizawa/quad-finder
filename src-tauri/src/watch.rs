//! FSEvents（notify）によるフォルダ監視。
//! 同じフォルダを複数タブが開いても監視は1つで済むよう参照カウントで管理する。

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, State};

pub struct Watchers {
    inner: Mutex<Inner>,
}

struct Inner {
    watcher: RecommendedWatcher,
    counts: HashMap<PathBuf, usize>,
}

impl Watchers {
    pub fn new(app: AppHandle) -> notify::Result<Self> {
        let watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(ev) = res else { return };
            if matches!(ev.kind, EventKind::Access(_)) {
                return;
            }
            // 変更されたパスとその親フォルダを通知 → そのフォルダを開いているタブが再読み込み
            let mut dirs = HashSet::new();
            for p in ev.paths {
                if let Some(parent) = p.parent() {
                    dirs.insert(parent.to_string_lossy().to_string());
                }
                dirs.insert(p.to_string_lossy().to_string());
            }
            let _ = app.emit("fs-changed", dirs.into_iter().collect::<Vec<_>>());
        })?;
        Ok(Self {
            inner: Mutex::new(Inner {
                watcher,
                counts: HashMap::new(),
            }),
        })
    }
}

#[tauri::command]
pub fn watch_dir(path: String, state: State<'_, Watchers>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
    let inner = &mut *guard;
    let p = PathBuf::from(path);
    let count = inner.counts.entry(p.clone()).or_insert(0);
    *count += 1;
    if *count == 1 {
        if let Err(e) = inner.watcher.watch(&p, RecursiveMode::NonRecursive) {
            inner.counts.remove(&p);
            return Err(e.to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn unwatch_dir(path: String, state: State<'_, Watchers>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
    let inner = &mut *guard;
    let p = PathBuf::from(path);
    if let Some(count) = inner.counts.get_mut(&p) {
        *count -= 1;
        if *count == 0 {
            inner.counts.remove(&p);
            let _ = inner.watcher.unwatch(&p);
        }
    }
    Ok(())
}
