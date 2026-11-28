#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) {
    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask};
    use std::ptr::{self, NonNull};
    use tauri::Emitter;

    let app = app.clone();
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // AppKit invokes the local monitor synchronously with a valid event.
        let button = unsafe { event.as_ref() }.buttonNumber();
        let action = match button {
            3 => "back",
            4 => "forward",
            _ => return event.as_ptr(),
        };
        let _ = app.emit("nav-mouse", action);
        ptr::null_mut()
    });
    // setup runs on the main thread, as required for AppKit event monitors.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::OtherMouseDown, &handler)
    };
    // Keep the monitor token alive for the process lifetime so navigation stays registered.
    if let Some(monitor) = monitor {
        std::mem::forget(monitor);
    }
}

#[cfg(not(target_os = "macos"))]
pub fn install(_app: &tauri::AppHandle) {}
