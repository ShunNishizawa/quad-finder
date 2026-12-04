use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
#[cfg(any(target_os = "macos", test))]
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct OpenTarget {
    dir: String,
    select: Vec<String>,
}

#[cfg(any(target_os = "macos", test))]
fn open_targets(
    paths: impl IntoIterator<Item = PathBuf>,
    is_dir: impl Fn(&Path) -> bool,
) -> Vec<OpenTarget> {
    let mut seen = HashSet::new();
    let mut directories = HashMap::new();
    let mut targets: Vec<OpenTarget> = Vec::new();
    for path in paths {
        if fs::symlink_metadata(&path).is_err() {
            continue;
        }
        // Dock のフォルダ URL などに付く末尾の / を除く。
        let path: PathBuf = path.components().collect();
        if !seen.insert(path.clone()) {
            continue;
        }
        let folder = is_dir(&path);
        let Some(dir) = (if folder {
            Some(path.as_path())
        } else {
            path.parent()
        })
        .and_then(Path::to_str) else {
            continue;
        };
        let Some(selection) = path.to_str() else {
            continue;
        };
        let index = *directories.entry(dir.to_owned()).or_insert_with(|| {
            let index = targets.len();
            targets.push(OpenTarget {
                dir: dir.to_owned(),
                select: Vec::new(),
            });
            index
        });
        if !folder {
            targets[index].select.push(selection.to_owned());
        }
    }
    targets
}

#[derive(Default)]
pub struct PendingOpen {
    targets: Mutex<Vec<OpenTarget>>,
    ready: AtomicBool,
}

impl PendingOpen {
    #[cfg(any(target_os = "macos", test))]
    fn buffer_or_emit(&self, targets: Vec<OpenTarget>) -> Option<Vec<OpenTarget>> {
        let mut pending = self.targets.lock().unwrap();
        if self.ready.load(Ordering::Relaxed) {
            Some(targets)
        } else {
            pending.extend(targets);
            None
        }
    }

    fn take(&self) -> Vec<OpenTarget> {
        let mut pending = self.targets.lock().unwrap();
        // キューと同じロックの中で切り替え、取り出しとの間に要求が残らないようにする。
        self.ready.store(true, Ordering::Relaxed);
        std::mem::take(&mut *pending)
    }
}

#[tauri::command]
pub fn take_pending_open(app: AppHandle, pending: State<'_, PendingOpen>) -> Vec<OpenTarget> {
    let targets = pending.take();
    if !targets.is_empty() {
        show_main_window(&app);
    }
    targets
}

#[cfg(target_os = "macos")]
pub fn open_paths(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let targets = open_targets(paths, Path::is_dir);
    if targets.is_empty() {
        return;
    }
    if let Some(targets) = app.state::<PendingOpen>().buffer_or_emit(targets) {
        let _ = app.emit("open-targets", &targets);
        show_main_window(app);
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "macos")]
pub use service::install_service;

#[cfg(target_os = "macos")]
mod service {
    use super::{open_paths, PathBuf};
    use crate::pasteboard::file_url_paths;
    use objc2::{
        define_class, msg_send, rc::Retained, DeclaredClass, MainThreadMarker, MainThreadOnly,
    };
    use objc2_app_kit::{NSApplication, NSPasteboard};
    use objc2_foundation::{NSArray, NSObject, NSString};
    use std::cell::OnceCell;
    use tauri::AppHandle;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        fn NSUpdateDynamicServices();
    }

    thread_local! {
        static PROVIDER: OnceCell<Retained<OpenServiceProvider>> = const { OnceCell::new() };
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = AppHandle]
        struct OpenServiceProvider;

        impl OpenServiceProvider {
            #[unsafe(method(openInQuadFinder:userData:error:))]
            fn open_in_quadfinder(
                &self,
                pasteboard: &NSPasteboard,
                _user_data: Option<&NSString>,
                _error: *mut *mut NSString,
            ) {
                let paths = file_url_paths(pasteboard);
                let paths = if paths.is_empty() {
                    legacy_filenames(pasteboard)
                } else {
                    paths
                };
                open_paths(self.ivars(), paths.into_iter().map(PathBuf::from));
            }
        }
    );

    // Finder がサービス用のペーストボードに旧形式でファイル名を渡す場合がある。
    #[allow(deprecated)]
    fn legacy_filenames(pasteboard: &NSPasteboard) -> Vec<String> {
        use objc2_app_kit::NSFilenamesPboardType;

        // SAFETY: NSFilenamesPboardType は AppKit の不変な文字列定数。
        let list = pasteboard.propertyListForType(unsafe { NSFilenamesPboardType });
        list.as_deref()
            .and_then(|list| list.downcast_ref::<NSArray>())
            .into_iter()
            .flat_map(|list| list.iter())
            .filter_map(|name| name.downcast_ref::<NSString>().map(ToString::to_string))
            .collect()
    }

    pub fn install_service(app: &AppHandle) -> Result<(), &'static str> {
        let mtm = MainThreadMarker::new().ok_or("サービスの登録にはメインスレッドが必要です")?;
        PROVIDER.with(|cell| {
            cell.get_or_init(|| {
                let object = OpenServiceProvider::alloc(mtm).set_ivars(app.clone());
                // SAFETY: NSObject を初期化し、AppKit が呼び出すセレクタを持つオブジェクトを登録する。
                // セルがメインスレッドでアプリの終了までオブジェクトを保持する。
                unsafe {
                    let provider: Retained<OpenServiceProvider> = msg_send![super(object), init];
                    NSApplication::sharedApplication(mtm).setServicesProvider(Some(&provider));
                    NSUpdateDynamicServices();
                    provider
                }
            });
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(dir: &Path, select: &[&Path]) -> OpenTarget {
        OpenTarget {
            dir: dir.to_str().unwrap().to_owned(),
            select: select
                .iter()
                .map(|p| p.to_str().unwrap().to_owned())
                .collect(),
        }
    }

    #[test]
    fn opens_folders_and_groups_files_in_input_order() {
        let root =
            std::env::temp_dir().join(format!("quadfinder-open-targets-{}", std::process::id()));
        let folder = root.join("folder");
        let other = root.join("other");
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&other).unwrap();
        let first = folder.join("z.txt");
        let second = folder.join("a.txt");
        let third = other.join("b.txt");
        for path in [&first, &second, &third] {
            fs::write(path, b"").unwrap();
        }

        let actual = open_targets(
            vec![
                first.clone(),
                root.join(""),
                folder.join("missing"),
                third.clone(),
                second.clone(),
                folder.clone(),
                first.clone(),
                root.clone(),
            ],
            Path::is_dir,
        );
        fs::remove_dir_all(&root).unwrap();

        assert_eq!(
            actual,
            vec![
                target(&folder, &[&first, &second]),
                target(&root, &[]),
                target(&other, &[&third])
            ]
        );
    }

    #[test]
    fn buffers_until_first_take_and_then_passes_targets_through() {
        let pending = PendingOpen::default();
        let dir = Path::new("/folder");
        let file = Path::new("/folder/file.txt");
        assert_eq!(pending.buffer_or_emit(vec![target(dir, &[])]), None);
        assert_eq!(pending.buffer_or_emit(vec![target(dir, &[file])]), None);
        assert_eq!(pending.take(), vec![target(dir, &[]), target(dir, &[file])]);
        assert!(pending.take().is_empty());
        assert_eq!(
            pending.buffer_or_emit(vec![target(dir, &[])]),
            Some(vec![target(dir, &[])])
        );
        assert!(pending.take().is_empty());
    }
}
