//! プレビュー関連：テキスト読み込み、Quick Lookサムネイル、Quick Lookパネル

use serde::Serialize;
#[cfg(target_os = "macos")]
use std::process::{Command, Stdio};
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::Read,
};
use tauri::{AppHandle, Manager, WebviewWindow};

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

/// 選択項目で Quick Look を開く。開いていれば閉じる。戻り値は操作後の表示状態。
#[tauri::command]
pub fn quick_look(window: WebviewWindow, paths: Vec<String>, index: usize) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    return quick_look_panel::toggle(&window, paths, index);

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, paths, index);
        Err("Quick LookはmacOSでのみ使用できます".into())
    }
}

#[cfg(target_os = "macos")]
mod quick_look_panel {
    use block2::RcBlock;
    use objc2::{
        define_class, msg_send,
        rc::{Retained, Weak},
        runtime::{AnyObject, ProtocolObject},
        DeclaredClass, MainThreadMarker, MainThreadOnly,
    };
    use objc2_app_kit::{
        NSApplication, NSEvent, NSEventMask, NSEventModifierFlags, NSResponder, NSWindow,
    };
    use objc2_foundation::{NSString, NSTimer, NSURL};
    use objc2_quick_look_ui::{QLPreviewItem, QLPreviewPanel, QLPreviewPanelDataSource};
    use std::{
        cell::{Cell, OnceCell, RefCell},
        ptr::{self, NonNull},
    };
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

    thread_local! {
        // NSResponder.nextResponder and QLPreviewPanel.dataSource do not retain the controller.
        // QuadFinder has one main window and the controller stays in its responder chain.
        static CONTROLLER: OnceCell<Retained<PreviewController>> = const { OnceCell::new() };
    }

    struct Session {
        paths: Vec<String>,
        items: Vec<Retained<NSURL>>,
        last_index: usize,
    }

    struct ControllerState {
        app: AppHandle,
        window: Weak<NSWindow>,
        session: RefCell<Option<Session>>,
        timer: Cell<Option<Retained<NSTimer>>>,
        _keys: Retained<AnyObject>,
    }

    define_class!(
        #[unsafe(super(NSResponder))]
        #[thread_kind = MainThreadOnly]
        #[ivars = ControllerState]
        struct PreviewController;

        impl PreviewController {
            #[unsafe(method(acceptsPreviewPanelControl:))]
            fn accepts_preview_panel_control(&self, _panel: &QLPreviewPanel) -> bool {
                self.ivars().session.borrow().is_some()
            }

            #[unsafe(method(beginPreviewPanelControl:))]
            fn begin_preview_panel_control(&self, panel: &QLPreviewPanel) {
                // SAFETY: AppKit just granted this responder control. CONTROLLER retains self.
                unsafe { panel.setDataSource(Some(ProtocolObject::from_ref(self))) };
            }

            #[unsafe(method(endPreviewPanelControl:))]
            fn end_preview_panel_control(&self, panel: &QLPreviewPanel) {
                // SAFETY: AppKit calls this before transferring control to another responder.
                unsafe { panel.setDataSource(None) };
            }
        }

        unsafe impl QLPreviewPanelDataSource for PreviewController {
            #[unsafe(method(numberOfPreviewItemsInPreviewPanel:))]
            fn number_of_items(&self, _panel: Option<&QLPreviewPanel>) -> isize {
                self.ivars()
                    .session
                    .borrow()
                    .as_ref()
                    .map_or(0, |session| session.items.len() as isize)
            }

            #[unsafe(method_id(previewPanel:previewItemAtIndex:))]
            fn item_at_index(
                &self,
                _panel: Option<&QLPreviewPanel>,
                index: isize,
            ) -> Option<Retained<ProtocolObject<dyn QLPreviewItem>>> {
                self.ivars()
                    .session
                    .borrow()
                    .as_ref()
                    .and_then(|session| session.items.get(usize::try_from(index).ok()?))
                    .cloned()
                    .map(ProtocolObject::from_retained)
            }
        }
    );

    impl PreviewController {
        fn install(
            window: &NSWindow,
            app: AppHandle,
            mtm: MainThreadMarker,
        ) -> Result<Retained<Self>, String> {
            let keys = install_key_monitor().ok_or("Quick Look のキー操作を登録できません")?;
            let this = Self::alloc(mtm).set_ivars(ControllerState {
                app,
                window: Weak::from(window),
                session: RefCell::new(None),
                timer: Cell::new(None),
                _keys: keys,
            });
            // SAFETY: Initialize the NSResponder, then insert it ahead of the existing
            // next responder. The caller retains it for the lifetime of the window.
            let controller: Retained<Self> = unsafe { msg_send![super(this), init] };
            unsafe {
                let next = window.nextResponder();
                controller.setNextResponder(next.as_deref());
                window.setNextResponder(Some(&controller));
            }
            Ok(controller)
        }

        fn owns(&self, panel: &QLPreviewPanel) -> bool {
            // SAFETY: AppKit access is confined to the main thread.
            unsafe { panel.currentController() }
                .is_some_and(|owner| ptr::eq(&*owner, self.as_ref() as &AnyObject))
        }

        fn start_tracking(&self) {
            // Quick Look exposes the index but does not document KVO notifications for it.
            // Read it on the main run loop while the panel is open, including mouse navigation.
            let tick = RcBlock::new(|timer: NonNull<NSTimer>| {
                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                let Some(controller) = installed_controller() else {
                    return;
                };
                // SAFETY: The timer runs on the main thread with the shared panel alive.
                let Some(panel) = (unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) }) else {
                    return;
                };
                if panel.isVisible() {
                    controller.publish_index(&panel);
                } else {
                    // SAFETY: AppKit supplies the running timer for the duration of the callback.
                    unsafe { timer.as_ref() }.invalidate();
                    controller.finish(mtm);
                }
            });
            // SAFETY: The sendable block captures nothing and is scheduled on the main run loop.
            let timer =
                unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.05, true, &tick) };
            if let Some(previous) = self.ivars().timer.replace(Some(timer)) {
                previous.invalidate();
            }
        }

        fn publish_index(&self, panel: &QLPreviewPanel) {
            if !self.owns(panel) {
                return;
            }
            // SAFETY: The panel belongs to this main-thread controller.
            let Ok(index) = usize::try_from(unsafe { panel.currentPreviewItemIndex() }) else {
                return;
            };
            let path = {
                let mut session = self.ivars().session.borrow_mut();
                let Some(session) = session.as_mut() else {
                    return;
                };
                let Some(path) = session.paths.get(index) else {
                    return;
                };
                if index == session.last_index {
                    return;
                }
                session.last_index = index;
                path.clone()
            };
            let _ = self.ivars().app.emit("quicklook-index", path);
        }

        fn close(&self, panel: &QLPreviewPanel, mtm: MainThreadMarker) {
            self.publish_index(panel);
            panel.orderOut(None);
            self.finish(mtm);
        }

        fn finish(&self, mtm: MainThreadMarker) {
            if let Some(timer) = self.ivars().timer.take() {
                timer.invalidate();
            }
            // This also handles the panel's own close button.
            if self.ivars().session.borrow_mut().take().is_some()
                && NSApplication::sharedApplication(mtm).isActive()
            {
                if let Some(window) = self
                    .ivars()
                    .window
                    .load()
                    .filter(|window| window.isVisible())
                {
                    window.makeKeyWindow();
                }
            }
        }
    }

    fn installed_controller() -> Option<Retained<PreviewController>> {
        CONTROLLER.with(|slot| slot.get().cloned())
    }

    fn install_key_monitor() -> Option<Retained<AnyObject>> {
        let handler = RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
            // SAFETY: AppKit invokes the local monitor on the main thread with a live event.
            let key = unsafe { event.as_ref() };
            // macOS virtual key codes for Space and Escape.
            if !matches!(key.keyCode(), 49 | 53)
                || key.modifierFlags().intersects(
                    NSEventModifierFlags::Command
                        | NSEventModifierFlags::Control
                        | NSEventModifierFlags::Option,
                )
            {
                return event.as_ptr();
            }
            let Some(mtm) = MainThreadMarker::new() else {
                return event.as_ptr();
            };
            // SAFETY: The shared panel is accessed on the main thread and only when it exists.
            if !unsafe { QLPreviewPanel::sharedPreviewPanelExists(mtm) } {
                return event.as_ptr();
            }
            let Some(panel) = (unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) }) else {
                return event.as_ptr();
            };
            if panel.isVisible()
                && panel.isKeyWindow()
                && key.windowNumber() == panel.windowNumber()
            {
                if let Some(controller) = installed_controller() {
                    controller.close(&panel, mtm);
                    return ptr::null_mut();
                }
            }
            event.as_ptr()
        });
        // SAFETY: Installation runs on the main thread and the monitor is kept with the controller.
        unsafe {
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &handler)
        }
    }

    pub(super) fn toggle(
        window: &WebviewWindow,
        paths: Vec<String>,
        index: usize,
    ) -> Result<bool, String> {
        // Synchronous macOS IPC enters through WebKit on the main thread.
        let mtm = MainThreadMarker::new().ok_or("メインスレッドで Quick Look を開けません")?;
        let panel = unsafe { QLPreviewPanel::sharedPreviewPanel(mtm) }
            .ok_or("Quick Look パネルを取得できません")?;
        if panel.isVisible() {
            if let Some(controller) = installed_controller() {
                controller.close(&panel, mtm);
            } else {
                panel.orderOut(None);
            }
            return Ok(false);
        }
        if index >= paths.len() {
            return Err("Quick Look の項目が選択されていません".into());
        }

        let controller = if let Some(controller) = installed_controller() {
            controller
        } else {
            let native = window.ns_window().map_err(|e| e.to_string())?;
            // SAFETY: Tauri returns the live NSWindow owned by this WebviewWindow.
            let native = unsafe { native.cast::<NSWindow>().as_ref() }
                .ok_or("ウインドウを取得できません")?;
            let controller = PreviewController::install(native, window.app_handle().clone(), mtm)?;
            CONTROLLER.with(|slot| {
                let _ = slot.set(controller.clone());
            });
            controller
        };
        let items = paths
            .iter()
            .map(|path| NSURL::fileURLWithPath(&NSString::from_str(path)))
            .collect();
        controller.ivars().session.replace(Some(Session {
            paths,
            items,
            last_index: index,
        }));

        // The responder chain changed when installing or reactivating the controller.
        unsafe { panel.updateController() };
        let ready = controller.owns(&panel);
        if ready {
            // SAFETY: We own the panel and the initial index is in bounds.
            unsafe {
                panel.reloadData();
                panel.setCurrentPreviewItemIndex(index as isize);
            }
        }
        panel.makeKeyAndOrderFront(None);
        // Some panel states resolve the responder chain only when the window becomes key.
        if !controller.owns(&panel) {
            unsafe { panel.updateController() };
            if !controller.owns(&panel) {
                controller.close(&panel, mtm);
                return Err("Quick Look パネルに選択項目を設定できません".into());
            }
        }
        if !ready {
            unsafe {
                panel.reloadData();
                panel.setCurrentPreviewItemIndex(index as isize);
            }
        }
        controller.start_tracking();
        Ok(true)
    }
}
