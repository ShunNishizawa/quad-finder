#[cfg(target_os = "macos")]
use objc2::{runtime::ProtocolObject, ClassType, MainThreadMarker};
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSPasteboard, NSPasteboardURLReadingFileURLsOnlyKey, NSPasteboardWriting};
#[cfg(target_os = "macos")]
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString, NSURL};

// macOS の同期 IPC コマンドは WebKit のメインスレッドで実行される。
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn write_file_urls(paths: Vec<String>) -> Result<(), String> {
    let _main_thread =
        MainThreadMarker::new().ok_or("メインスレッドでクリップボードにアクセスできません")?;
    let urls: Vec<_> = paths
        .iter()
        .map(|path| {
            let url = NSURL::fileURLWithPath(&NSString::from_str(path));
            ProtocolObject::<dyn NSPasteboardWriting>::from_retained(url)
        })
        .collect();
    let objects = NSArray::from_retained_slice(&urls);
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    if !pasteboard.writeObjects(&objects) {
        return Err("クリップボードにファイルを書き込めませんでした".to_string());
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn write_file_urls(paths: Vec<String>) -> Result<(), String> {
    let _ = paths;
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn read_file_urls() -> Result<Vec<String>, String> {
    let _main_thread =
        MainThreadMarker::new().ok_or("メインスレッドでクリップボードにアクセスできません")?;
    let pasteboard = NSPasteboard::generalPasteboard();
    Ok(existing_paths(file_url_paths(&pasteboard)))
}

#[cfg(target_os = "macos")]
pub(crate) fn file_url_paths(pasteboard: &NSPasteboard) -> Vec<String> {
    let classes = NSArray::from_slice(&[NSURL::class()]);
    let only_file_urls = NSNumber::numberWithBool(true);
    // SAFETY: このオプションのキーと値の型は NSString と NSNumber (BOOL)。
    let options = unsafe {
        NSDictionary::from_slices(
            &[NSPasteboardURLReadingFileURLsOnlyKey],
            &[only_file_urls.as_ref()],
        )
    };
    // SAFETY: NSURL は NSPasteboardReading に準拠し、上記は有効な読み取りオプション。
    let objects = unsafe { pasteboard.readObjectsForClasses_options(&classes, Some(&options)) };
    objects
        .iter()
        .flat_map(|objects| objects.iter())
        .filter_map(|object| object.downcast_ref::<NSURL>()?.path())
        .map(|path| path.to_string())
        .collect()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn read_file_urls() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn existing_paths(paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|path| std::fs::symlink_metadata(path).is_ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::existing_paths;
    use std::{
        env, fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn keeps_existing_paths_in_input_order() {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "quadfinder-pasteboard-{}-{timestamp}",
            std::process::id()
        ));
        fs::create_dir(&dir).unwrap();
        let first = dir.join("z.txt");
        let second = dir.join("a.txt");
        fs::write(&first, b"").unwrap();
        fs::write(&second, b"").unwrap();

        let first = first.to_str().unwrap().to_owned();
        let second = second.to_str().unwrap().to_owned();
        let missing = dir.join("missing.txt").to_str().unwrap().to_owned();
        let actual = existing_paths(vec![first.clone(), missing, second.clone()]);

        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(actual, vec![first, second]);
    }
}
