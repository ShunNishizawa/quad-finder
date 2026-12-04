//! NSWorkspace のファイルアイコンを WebView に返すカスタム URI スキーム。

use tauri::{http, UriSchemeContext, UriSchemeResponder, Wry};

#[cfg(any(target_os = "macos", test))]
use std::{collections::HashMap, path::Path};

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, PartialEq, Eq, Hash, Clone)]
enum CacheKey {
    Extension(String),
    Path(String),
}

#[cfg(any(target_os = "macos", test))]
fn decode_path(encoded: &str) -> Option<String> {
    let mut decoded = Vec::with_capacity(encoded.len());
    let mut bytes = encoded.strip_prefix('/')?.bytes();
    while let Some(byte) = bytes.next() {
        let decoded_byte = if byte == b'%' {
            let high = (bytes.next()? as char).to_digit(16)?;
            let low = (bytes.next()? as char).to_digit(16)?;
            (high * 16 + low) as u8
        } else {
            byte
        };
        decoded.push(decoded_byte);
    }
    let path = String::from_utf8(decoded).ok()?;
    (path.starts_with('/') && !path.contains('\0')).then_some(path)
}

#[cfg(any(target_os = "macos", test))]
fn icon_size(query: Option<&str>) -> u32 {
    let size = query
        .unwrap_or_default()
        .split('&')
        .find_map(|part| part.strip_prefix("size="))
        .filter(|value| !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()));
    let Some(size) = size else { return 32 };
    let pixels = size.bytes().fold(0, |pixels, digit| {
        (pixels * 10 + u32::from(digit - b'0')).min(512)
    });
    pixels.max(16)
}

#[cfg(any(target_os = "macos", test))]
fn cache_key(path: &Path, is_regular_file: bool) -> CacheKey {
    if is_regular_file {
        if let Some(ext) = path.extension().and_then(|ext| ext.to_str()) {
            let ext = ext.to_lowercase();
            if !ext.is_empty() && !crate::fsops::PACKAGE_EXTS.contains(&ext.as_str()) {
                return CacheKey::Extension(ext);
            }
        }
    }
    CacheKey::Path(path.to_string_lossy().into_owned())
}

#[cfg(any(target_os = "macos", test))]
struct IconCache {
    capacity: usize,
    clock: u64,
    entries: HashMap<(CacheKey, u32), (u64, Vec<u8>)>,
}

#[cfg(any(target_os = "macos", test))]
impl IconCache {
    fn new(capacity: usize) -> Self {
        Self {
            capacity,
            clock: 0,
            entries: HashMap::new(),
        }
    }

    fn get(&mut self, key: &(CacheKey, u32)) -> Option<Vec<u8>> {
        let (last_used, png) = self.entries.get_mut(key)?;
        self.clock += 1;
        *last_used = self.clock;
        Some(png.clone())
    }

    fn insert(&mut self, key: (CacheKey, u32), png: Vec<u8>) {
        if self.capacity == 0 {
            return;
        }
        if self.entries.len() == self.capacity && !self.entries.contains_key(&key) {
            if let Some(oldest) = self
                .entries
                .iter()
                .min_by_key(|(_, (last_used, _))| *last_used)
                .map(|(key, _)| key.clone())
            {
                self.entries.remove(&oldest);
            }
        }
        self.clock += 1;
        self.entries.insert(key, (self.clock, png));
    }
}

pub fn serve(
    context: UriSchemeContext<'_, Wry>,
    request: http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    #[cfg(target_os = "macos")]
    if request.method() == http::Method::GET && request.uri().host() == Some("localhost") {
        let app = context.app_handle().clone();
        let uri = request.into_parts().0.uri;
        tauri::async_runtime::spawn_blocking(move || {
            let png = macos::load(&app, &uri);
            responder.respond(response(png));
        });
        return;
    }

    let _ = (context, request);
    responder.respond(response(None));
}

fn response(png: Option<Vec<u8>>) -> http::Response<Vec<u8>> {
    match png {
        Some(png) => http::Response::builder()
            .header(http::header::CONTENT_TYPE, "image/png")
            .header(http::header::CACHE_CONTROL, "max-age=86400")
            .body(png),
        None => http::Response::builder()
            .status(http::StatusCode::NOT_FOUND)
            .body(Vec::new()),
    }
    .expect("static icon response headers are valid")
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::{rc::autoreleasepool, AnyThread, MainThreadMarker};
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation, NSDeviceRGBColorSpace,
        NSGraphicsContext, NSRectFillUsingOperation, NSWorkspace,
    };
    use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSSize, NSString};
    use std::{
        fs, ptr,
        sync::{mpsc, LazyLock, Mutex},
    };
    use tauri::AppHandle;

    static CACHE: LazyLock<Mutex<IconCache>> = LazyLock::new(|| Mutex::new(IconCache::new(2048)));

    pub fn load(app: &AppHandle, uri: &http::Uri) -> Option<Vec<u8>> {
        let path = decode_path(uri.path())?;
        let meta = fs::symlink_metadata(&path).ok()?;
        let size = icon_size(uri.query());
        let key = (cache_key(Path::new(&path), meta.is_file()), size);
        if let Some(png) = CACHE.lock().ok()?.get(&key) {
            return Some(png);
        }

        // NSWorkspace may share NSImage instances. Keep lookups and drawing on AppKit's
        // main thread, without holding the cache lock or waiting there for the worker.
        let (sender, receiver) = mpsc::channel();
        app.run_on_main_thread(move || {
            let png = (|| {
                // Concurrent requests can miss before the first render has finished.
                if let Some(png) = CACHE.lock().ok()?.get(&key) {
                    return Some(png);
                }
                let mtm = MainThreadMarker::new()?;
                let png = autoreleasepool(|_| render_png(&path, size, mtm))?;
                CACHE.lock().ok()?.insert(key, png.clone());
                Some(png)
            })();
            let _ = sender.send(png);
        })
        .ok()?;
        receiver.recv().ok().flatten()
    }

    fn render_png(path: &str, size: u32, _mtm: MainThreadMarker) -> Option<Vec<u8>> {
        let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path));
        let pixels = size as isize;
        // SAFETY: NULL requests owned bitmap storage. The row is explicitly RGBA8.
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(), ptr::null_mut(), pixels, pixels, 8, 4, true, false,
                NSDeviceRGBColorSpace, pixels * 4, 32,
            )
        }?;
        let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
        let rect = NSRect::new(NSPoint::ZERO, NSSize::new(f64::from(size), f64::from(size)));
        let previous = NSGraphicsContext::currentContext();
        NSGraphicsContext::setCurrentContext(Some(&context));
        NSRectFillUsingOperation(rect, NSCompositingOperation::Clear);
        image.drawInRect_fromRect_operation_fraction(
            rect,
            NSRect::ZERO,
            NSCompositingOperation::SourceOver,
            1.0,
        );
        NSGraphicsContext::setCurrentContext(previous.as_deref());

        // SAFETY: The empty properties dictionary is valid for PNG.
        let png = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(png.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_uri_path_with_utf8_and_reserved_characters() {
        assert_eq!(
            decode_path("/%2FUsers%2Fshun%2F%E6%9B%B8%E9%A1%9E%20%23%3F%2B%252F.pdf").as_deref(),
            Some("/Users/shun/書類 #?+%2F.pdf")
        );
        assert_eq!(decode_path("/%2fA+B").as_deref(), Some("/A+B"));
        assert_eq!(decode_path("/%2F").as_deref(), Some("/"));
    }

    #[test]
    fn rejects_invalid_or_non_absolute_paths() {
        for path in [
            "/relative%2Ffile",
            "/%2Fbad%G1",
            "/%2Fbad%",
            "/%2F%FF",
            "/%2F%00",
            "/",
        ] {
            assert_eq!(decode_path(path), None, "{path}");
        }
    }

    #[test]
    fn clamps_size_and_defaults_for_invalid_values() {
        assert_eq!(icon_size(Some("size=0")), 16);
        assert_eq!(icon_size(Some("size=16")), 16);
        assert_eq!(icon_size(Some("v=1&size=48")), 48);
        assert_eq!(icon_size(Some("size=1024")), 512);
        assert_eq!(icon_size(Some("size=999999999999999999999999")), 512);
        assert_eq!(icon_size(Some("size=NaN")), 32);
        assert_eq!(icon_size(None), 32);
    }

    #[test]
    fn shares_regular_file_icons_by_lowercase_extension() {
        assert_eq!(
            cache_key(Path::new("/one/notes.PDF"), true),
            CacheKey::Extension("pdf".into())
        );
        assert_eq!(
            cache_key(Path::new("/one/notes.PDF"), true),
            cache_key(Path::new("/two/plan.pdf"), true)
        );
    }

    #[test]
    fn keeps_directories_bundles_and_extensionless_files_separate() {
        for (path, regular) in [
            ("/one/folder.pdf", false),
            ("/two/Safari.app", false),
            ("/three/tool.BUNDLE", true),
            ("/bin/ls", true),
            ("/one/.zshrc", true),
            ("/one/name.", true),
        ] {
            assert_eq!(
                cache_key(Path::new(path), regular),
                CacheKey::Path(path.into())
            );
        }
    }

    #[test]
    fn evicts_the_least_recently_used_icon_and_keys_by_size() {
        let mut cache = IconCache::new(2);
        let small = (CacheKey::Extension("pdf".into()), 16);
        let large = (CacheKey::Extension("pdf".into()), 64);
        let folder = (CacheKey::Path("/tmp/folder".into()), 16);
        cache.insert(small.clone(), vec![1]);
        cache.insert(large.clone(), vec![2]);
        assert_eq!(cache.get(&small), Some(vec![1]));
        cache.insert(folder.clone(), vec![3]);
        assert_eq!(cache.get(&large), None);
        assert_eq!(cache.get(&small), Some(vec![1]));
        assert_eq!(cache.get(&folder), Some(vec![3]));
        cache.insert(folder.clone(), vec![4]);
        assert_eq!(cache.get(&folder), Some(vec![4]));
        assert_eq!(cache.get(&small), Some(vec![1]));
    }
}
