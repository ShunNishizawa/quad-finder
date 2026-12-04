//! コピー・移動の進捗、キャンセル、元の場所への復元。

use crate::fsops::unique_dest;
use serde::{Deserialize, Serialize};
use std::{
    collections::{hash_map::Entry, HashMap},
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PathPair {
    pub from: String,
    pub to: String,
}

impl PathPair {
    fn new(from: &Path, to: &Path) -> Self {
        Self {
            from: from.to_string_lossy().into_owned(),
            to: to.to_string_lossy().into_owned(),
        }
    }
}

#[derive(Serialize)]
pub struct ItemResult {
    pub from: String,
    pub to: Option<String>,
    pub error: Option<String>,
}

#[derive(Default, Serialize)]
pub struct TransferResult {
    completed: Vec<PathPair>,
    cancelled: bool,
    error: Option<String>,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    total_bytes: u64,
    done_bytes: u64,
    total_items: u64,
    done_items: u64,
    current: String,
}

#[derive(Default)]
pub struct Jobs(Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>);

struct Job {
    jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    id: String,
    cancelled: Arc<AtomicBool>,
}

impl Drop for Job {
    fn drop(&mut self) {
        self.jobs.lock().unwrap().remove(&self.id);
    }
}

#[tauri::command]
pub fn cancel_job(job_id: String, jobs: State<'_, Jobs>) {
    if let Some(cancelled) = jobs.0.lock().unwrap().get(&job_id) {
        cancelled.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn copy_items(
    sources: Vec<String>,
    dest_dir: String,
    on_progress: Channel<Progress>,
    job_id: String,
    jobs: State<'_, Jobs>,
) -> Result<TransferResult, String> {
    start_transfer(sources, dest_dir, on_progress, job_id, &jobs, false).await
}

#[tauri::command]
pub async fn move_items(
    sources: Vec<String>,
    dest_dir: String,
    on_progress: Channel<Progress>,
    job_id: String,
    jobs: State<'_, Jobs>,
) -> Result<TransferResult, String> {
    start_transfer(sources, dest_dir, on_progress, job_id, &jobs, true).await
}

async fn start_transfer(
    sources: Vec<String>,
    dest_dir: String,
    on_progress: Channel<Progress>,
    job_id: String,
    jobs: &Jobs,
    moving: bool,
) -> Result<TransferResult, String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut active = jobs.0.lock().unwrap();
        match active.entry(job_id.clone()) {
            Entry::Vacant(entry) => entry.insert(cancelled.clone()),
            Entry::Occupied(_) => return Err("同じ ID の処理がすでに実行中です".into()),
        };
    }
    let job = Job {
        jobs: jobs.0.clone(),
        id: job_id,
        cancelled,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let result = run_transfer(
            sources.into_iter().map(PathBuf::from).collect(),
            Path::new(&dest_dir),
            moving,
            &job.cancelled,
            Duration::from_millis(100),
            |progress| {
                let _ = on_progress.send(progress.clone());
            },
        );
        drop(job);
        result
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Default)]
struct Count {
    bytes: u64,
    items: u64,
}

fn check_cancelled(cancelled: &AtomicBool) -> io::Result<()> {
    if cancelled.load(Ordering::Relaxed) {
        Err(io::Error::new(
            io::ErrorKind::Interrupted,
            "処理を中止しました",
        ))
    } else {
        Ok(())
    }
}

fn count_tree(source: &Path, cancelled: &AtomicBool) -> io::Result<Count> {
    check_cancelled(cancelled)?;
    let meta = fs::symlink_metadata(source)?;
    let mut count = Count {
        bytes: if meta.is_file() { meta.len() } else { 0 },
        items: 1,
    };
    if meta.is_dir() {
        for child in fs::read_dir(source)? {
            let child = count_tree(&child?.path(), cancelled)?;
            count.bytes += child.bytes;
            count.items += child.items;
        }
    }
    Ok(count)
}

struct Reporter<'a> {
    progress: Progress,
    cancelled: &'a AtomicBool,
    interval: Duration,
    last_sent: Option<Instant>,
    send: &'a mut dyn FnMut(&Progress),
}

impl Reporter<'_> {
    fn report(&mut self, final_update: bool) {
        let now = Instant::now();
        if final_update
            || self
                .last_sent
                .is_none_or(|last| now.duration_since(last) >= self.interval)
        {
            (self.send)(&self.progress);
            self.last_sent = Some(now);
        }
    }

    fn current(&mut self, path: &Path) {
        self.progress.current = path
            .file_name()
            .unwrap_or(path.as_os_str())
            .to_string_lossy()
            .into_owned();
        self.report(false);
    }
}

#[cfg(unix)]
fn same_volume(source: &fs::Metadata, dest: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    source.dev() == dest.dev()
}

#[cfg(not(unix))]
fn same_volume(_source: &fs::Metadata, _dest: &fs::Metadata) -> bool {
    true // 実際に別ボリュームなら rename の結果を見てコピーに切り替える。
}

fn run_transfer(
    sources: Vec<PathBuf>,
    dest: &Path,
    moving: bool,
    cancelled: &AtomicBool,
    interval: Duration,
    mut send: impl FnMut(&Progress),
) -> TransferResult {
    let mut reporter = Reporter {
        progress: Progress::default(),
        cancelled,
        interval,
        last_sent: None,
        send: &mut send,
    };
    let mut result = TransferResult::default();
    if let Err(error) = transfer(sources, dest, moving, &mut reporter, &mut result.completed) {
        if error.kind() == io::ErrorKind::Interrupted && cancelled.load(Ordering::Relaxed) {
            result.cancelled = true;
        } else {
            result.error = Some(error.to_string());
        }
    }
    reporter.progress.current.clear();
    reporter.report(true);
    result
}

fn transfer(
    sources: Vec<PathBuf>,
    dest: &Path,
    moving: bool,
    reporter: &mut Reporter<'_>,
    completed: &mut Vec<PathPair>,
) -> io::Result<()> {
    let canonical_dest = dest.canonicalize()?;
    let dest_meta = fs::metadata(&canonical_dest)?;
    let mut planned = Vec::new();
    for source in sources {
        check_cancelled(reporter.cancelled)?;
        let parent = source
            .parent()
            .filter(|_| source.file_name().is_some())
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "不正なパスです"))?;
        if moving && parent.canonicalize()? == canonical_dest {
            continue;
        }
        let meta = fs::symlink_metadata(&source)?;
        if meta.is_dir() && canonical_dest.starts_with(source.canonicalize()?) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!(
                    "「{}」をそれ自身の中にコピー・移動することはできません",
                    source.display()
                ),
            ));
        }
        let rename = moving && same_volume(&meta, &dest_meta);
        let count = if rename {
            Count { bytes: 0, items: 1 }
        } else {
            count_tree(&source, reporter.cancelled)?
        };
        reporter.progress.total_bytes += count.bytes;
        reporter.progress.total_items += count.items;
        planned.push((source, rename));
    }
    reporter.report(false);

    for (source, mut rename) in planned {
        check_cancelled(reporter.cancelled)?;
        let name = source.file_name().unwrap().to_string_lossy();
        loop {
            let target = unique_dest(dest, &name);
            let before = (reporter.progress.done_bytes, reporter.progress.done_items);
            let outcome = if moving {
                move_one(&source, &target, reporter, &mut rename)
            } else {
                copy_tree(&source, &target, reporter)
            };
            match outcome {
                Ok(()) => {
                    completed.push(PathPair::new(&source, &target));
                    break;
                }
                Err(error) => {
                    (reporter.progress.done_bytes, reporter.progress.done_items) = before;
                    if error.kind() == io::ErrorKind::AlreadyExists
                        && fs::symlink_metadata(&target).is_ok()
                    {
                        check_cancelled(reporter.cancelled)?;
                        continue;
                    }
                    return Err(io::Error::new(
                        error.kind(),
                        format!("{}: {error}", source.display()),
                    ));
                }
            }
        }
    }
    Ok(())
}

fn copy_tree(source: &Path, target: &Path, reporter: &mut Reporter<'_>) -> io::Result<()> {
    check_cancelled(reporter.cancelled)?;
    let meta = fs::symlink_metadata(source)?;
    reporter.current(source);
    if meta.is_dir() {
        fs::create_dir(target)?;
        let outcome = (|| {
            for child in fs::read_dir(source)? {
                let child = child?;
                copy_tree(&child.path(), &target.join(child.file_name()), reporter)?;
            }
            check_cancelled(reporter.cancelled)
        })();
        finish_copy(target, outcome)?;
    } else if meta.is_file() {
        // 先に作成権を確保する。同名の別ジョブのファイルを上書き・削除しない。
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)?;
        let base = reporter.progress.done_bytes;
        let outcome = copy_regular(source, target, reporter)
            .and_then(|()| check_cancelled(reporter.cancelled));
        finish_copy(target, outcome)?;
        reporter.progress.done_bytes = base + meta.len();
    } else if meta.is_symlink() {
        copy_symlink(source, target)?;
    } else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "この種類のファイルはコピーできません",
        ));
    }
    reporter.progress.done_items += 1;
    reporter.report(false);
    Ok(())
}

fn finish_copy(target: &Path, outcome: io::Result<()>) -> io::Result<()> {
    if let Err(error) = outcome {
        if let Err(cleanup) = remove_item(target) {
            if cleanup.kind() != io::ErrorKind::NotFound {
                return Err(io::Error::other(format!(
                    "{error}。コピー途中の「{}」を削除できませんでした: {cleanup}",
                    target.display()
                )));
            }
        }
        return Err(error);
    }
    Ok(())
}

fn remove_item(path: &Path) -> io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(unix)]
fn copy_symlink(source: &Path, target: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(source)?, target)
}

#[cfg(windows)]
fn copy_symlink(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::fs::{symlink_dir, symlink_file, FileTypeExt};
    let link = fs::read_link(source)?;
    if fs::symlink_metadata(source)?.file_type().is_symlink_dir() {
        symlink_dir(link, target)
    } else {
        symlink_file(link, target)
    }
}

fn move_one(
    source: &Path,
    target: &Path,
    reporter: &mut Reporter<'_>,
    rename: &mut bool,
) -> io::Result<()> {
    check_cancelled(reporter.cancelled)?;
    if *rename {
        reporter.current(source);
        match rename_exclusive(source, target) {
            Ok(()) => {
                reporter.progress.done_items += 1;
                reporter.report(false);
                return Ok(());
            }
            Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {
                let count = count_tree(source, reporter.cancelled)?;
                reporter.progress.total_bytes += count.bytes;
                reporter.progress.total_items += count.items - 1;
                *rename = false;
            }
            Err(e) => return Err(e),
        }
    }
    copy_tree(source, target, reporter)?;
    finish_copy(target, check_cancelled(reporter.cancelled))?;
    // 削除途中で失敗した場合、完全なコピーを復旧に使えるよう残す。
    remove_item(source).map_err(|e| {
        io::Error::other(format!(
            "移動元を削除できませんでした。コピーは「{}」にあります: {e}",
            target.display()
        ))
    })
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn rename_exclusive(source: &Path, target: &Path) -> io::Result<()> {
    ensure_free(target)?;
    fs::rename(source, target)
}

fn ensure_free(target: &Path) -> io::Result<()> {
    match fs::symlink_metadata(target) {
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "元の場所に同名の項目があります",
        )),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

#[cfg(not(target_os = "macos"))]
fn copy_regular(source: &Path, target: &Path, _reporter: &mut Reporter<'_>) -> io::Result<()> {
    fs::copy(source, target).map(|_| ())
}

#[tauri::command]
pub async fn restore_items(pairs: Vec<PathPair>) -> Result<Vec<ItemResult>, String> {
    tauri::async_runtime::spawn_blocking(move || restore(pairs))
        .await
        .map_err(|e| e.to_string())
}

fn restore(pairs: Vec<PathPair>) -> Vec<ItemResult> {
    let cancelled = AtomicBool::new(false);
    let mut reporter = Reporter {
        progress: Progress::default(),
        cancelled: &cancelled,
        interval: Duration::from_millis(100),
        last_sent: None,
        send: &mut |_| {},
    };
    pairs
        .into_iter()
        .map(|pair| {
            let source = Path::new(&pair.to);
            let target = Path::new(&pair.from);
            let error = ensure_free(target)
                .and_then(|()| move_one(source, target, &mut reporter, &mut true))
                .err()
                .map(|e| format!("{}: {e}", target.display()));
            ItemResult {
                from: pair.from,
                to: Some(pair.to),
                error,
            }
        })
        .collect()
}

#[cfg(target_os = "macos")]
use macos::copy_regular;
#[cfg(target_os = "macos")]
pub(crate) use macos::rename_exclusive;

#[cfg(target_os = "macos")]
mod macos {
    use super::{check_cancelled, Reporter};
    use std::{
        ffi::{c_char, c_int, c_void, CString},
        io,
        os::unix::ffi::OsStrExt,
        path::Path,
    };

    // macOS SDK の copyfile.h / sys/stdio.h。
    type State = *mut c_void;
    const COPYFILE_ALL: u32 = 0x0f;
    const COPYFILE_NOFOLLOW: u32 = (1 << 18) | (1 << 19);
    const COPYFILE_STATE_STATUS_CB: u32 = 6;
    const COPYFILE_STATE_STATUS_CTX: u32 = 7;
    const COPYFILE_STATE_COPIED: u32 = 8;
    const COPYFILE_COPY_DATA: c_int = 4;
    const COPYFILE_PROGRESS: c_int = 4;
    const COPYFILE_CONTINUE: c_int = 0;
    const COPYFILE_QUIT: c_int = 2;
    const RENAME_EXCL: u32 = 4;

    extern "C" {
        fn copyfile(from: *const c_char, to: *const c_char, state: State, flags: u32) -> c_int;
        fn copyfile_state_alloc() -> State;
        fn copyfile_state_free(state: State) -> c_int;
        fn copyfile_state_set(state: State, flag: u32, src: *const c_void) -> c_int;
        fn copyfile_state_get(state: State, flag: u32, dst: *mut c_void) -> c_int;
        fn renamex_np(from: *const c_char, to: *const c_char, flags: u32) -> c_int;
    }

    struct CopyState(State);
    impl Drop for CopyState {
        fn drop(&mut self) {
            unsafe { copyfile_state_free(self.0) };
        }
    }

    struct CopyContext<'a, 'b> {
        reporter: &'a mut Reporter<'b>,
        base: u64,
    }

    unsafe extern "C" fn status(
        action: c_int,
        stage: c_int,
        state: State,
        _from: *const c_char,
        _to: *const c_char,
        context: *mut c_void,
    ) -> c_int {
        // copyfile は同期的に呼び出し、CopyContext はその間だけ生存する。
        let context = &mut *context.cast::<CopyContext<'_, '_>>();
        if check_cancelled(context.reporter.cancelled).is_err() {
            return COPYFILE_QUIT;
        }
        if action == COPYFILE_COPY_DATA && stage == COPYFILE_PROGRESS {
            let mut copied = 0_i64; // Darwin の off_t
            if copyfile_state_get(
                state,
                COPYFILE_STATE_COPIED,
                (&mut copied as *mut i64).cast(),
            ) == 0
            {
                context.reporter.progress.done_bytes = context.base + copied.max(0) as u64;
                context.reporter.report(false);
            }
        }
        if check_cancelled(context.reporter.cancelled).is_err() {
            COPYFILE_QUIT
        } else {
            COPYFILE_CONTINUE
        }
    }

    fn c_path(path: &Path) -> io::Result<CString> {
        CString::new(path.as_os_str().as_bytes()).map_err(Into::into)
    }

    pub(crate) fn rename_exclusive(source: &Path, target: &Path) -> io::Result<()> {
        let (source, target) = (c_path(source)?, c_path(target)?);
        if unsafe { renamex_np(source.as_ptr(), target.as_ptr(), RENAME_EXCL) } == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub(super) fn copy_regular(
        source: &Path,
        target: &Path,
        reporter: &mut Reporter<'_>,
    ) -> io::Result<()> {
        let (source, target) = (c_path(source)?, c_path(target)?);
        let state = unsafe { copyfile_state_alloc() };
        if state.is_null() {
            return Err(io::Error::last_os_error());
        }
        let state = CopyState(state);
        let base = reporter.progress.done_bytes;
        let mut context = CopyContext { reporter, base };
        let result = unsafe {
            if copyfile_state_set(state.0, COPYFILE_STATE_STATUS_CB, status as *const c_void) != 0
                || copyfile_state_set(
                    state.0,
                    COPYFILE_STATE_STATUS_CTX,
                    (&mut context as *mut CopyContext<'_, '_>).cast(),
                ) != 0
            {
                return Err(io::Error::last_os_error());
            }
            copyfile(
                source.as_ptr(),
                target.as_ptr(),
                state.0,
                COPYFILE_ALL | COPYFILE_NOFOLLOW,
            )
        };
        if result == 0 {
            Ok(())
        } else {
            let error = io::Error::last_os_error();
            check_cancelled(context.reporter.cancelled)?;
            Err(error)
        }
    }
}
#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicBool, AtomicUsize, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("quadfinder-test-{}-{now}-{id}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn join(&self, path: &str) -> PathBuf {
            self.0.join(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    use super::*;

    fn pair(from: &Path, to: &Path) -> PathPair {
        PathPair {
            from: from.to_str().unwrap().into(),
            to: to.to_str().unwrap().into(),
        }
    }

    #[cfg(unix)]
    #[test]
    fn counts_directories_and_symlinks_without_following_them() {
        let tmp = TempDir::new();
        let source = tmp.join("source");
        fs::create_dir_all(source.join("sub")).unwrap();
        fs::write(source.join("sub/file"), b"hello").unwrap();
        fs::write(tmp.join("external"), [0; 300]).unwrap();
        std::os::unix::fs::symlink(tmp.join("external"), source.join("link")).unwrap();
        std::os::unix::fs::symlink(&source, source.join("loop")).unwrap();
        std::os::unix::fs::symlink(tmp.join("missing"), source.join("broken")).unwrap();
        let count = count_tree(&source, &AtomicBool::new(false)).unwrap();
        assert_eq!((count.bytes, count.items), (5, 6));
    }

    #[test]
    fn restores_other_items_even_if_an_original_location_is_taken() {
        let tmp = TempDir::new();
        let first = tmp.join("first");
        let second = tmp.join("second");
        let moved_first = tmp.join("moved-first");
        let moved_second = tmp.join("moved-second");
        fs::write(&first, b"existing").unwrap();
        fs::write(&moved_first, b"one").unwrap();
        fs::write(&moved_second, b"two").unwrap();
        let results = restore(vec![
            pair(&first, &moved_first),
            pair(&second, &moved_second),
        ]);
        assert!(results[0].error.is_some());
        assert!(results[1].error.is_none());
        assert_eq!(fs::read(&first).unwrap(), b"existing");
        assert_eq!(fs::read(&moved_first).unwrap(), b"one");
        assert_eq!(fs::read(&second).unwrap(), b"two");
        assert!(!moved_second.exists());
    }

    #[test]
    fn same_volume_move_counts_selected_items_and_skips_the_destination_folder() {
        let tmp = TempDir::new();
        let dir = tmp.join("folder");
        let dest = tmp.join("dest");
        fs::create_dir(&dir).unwrap();
        fs::create_dir(&dest).unwrap();
        fs::write(dir.join("file"), b"one").unwrap();
        let skipped = dest.join("existing");
        fs::write(&skipped, b"two").unwrap();

        let mut final_progress = Progress::default();
        let result = run_transfer(
            vec![dir.clone(), skipped.clone()],
            &dest,
            true,
            &AtomicBool::new(false),
            Duration::from_millis(100),
            |progress| final_progress = progress.clone(),
        );

        assert!(result.error.is_none(), "{:?}", result.error);
        assert_eq!(result.completed.len(), 1);
        let moved = &result.completed[0];
        assert_eq!(moved.from, dir.to_str().unwrap());
        assert_eq!(moved.to, dest.join("folder").to_str().unwrap());
        assert_eq!(
            (final_progress.done_items, final_progress.total_items),
            (1, 1)
        );
        assert_eq!(
            (final_progress.done_bytes, final_progress.total_bytes),
            (0, 0)
        );
        assert_eq!(fs::read(dest.join("folder/file")).unwrap(), b"one");
        assert_eq!(fs::read(skipped).unwrap(), b"two");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn cancellation_removes_the_in_progress_directory_and_keeps_completed_items() {
        let tmp = TempDir::new();
        let first = tmp.join("first");
        let second = tmp.join("second");
        let dest = tmp.join("dest");
        fs::write(&first, b"one").unwrap();
        fs::create_dir(&second).unwrap();
        fs::write(second.join("large"), vec![7; 8 * 1024 * 1024]).unwrap();
        fs::create_dir(&dest).unwrap();
        let cancelled = AtomicBool::new(false);
        let mut saw_partial_bytes = false;
        let result = run_transfer(
            vec![first, second],
            &dest,
            false,
            &cancelled,
            std::time::Duration::ZERO,
            |progress| {
                if progress.done_bytes > 3 && progress.done_bytes < progress.total_bytes {
                    saw_partial_bytes = true;
                    cancelled.store(true, Ordering::Relaxed);
                }
            },
        );
        assert!(
            saw_partial_bytes,
            "copyfile must report bytes during the second item"
        );
        assert!(result.cancelled);
        assert!(result.error.is_none(), "{:?}", result.error);
        assert_eq!(result.completed.len(), 1);
        assert_eq!(fs::read(dest.join("first")).unwrap(), b"one");
        assert!(!dest.join("second").exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn copies_finder_tags_permissions_and_modification_time() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = TempDir::new();
        let source = tmp.join("tagged");
        let dest = tmp.join("dest");
        let tags = "com.apple.metadata:_kMDItemUserTags";
        let mut tag_value = Vec::new();
        plist::to_writer_binary(&mut tag_value, &vec!["Red\n6"]).unwrap();
        fs::write(&source, b"contents").unwrap();
        xattr::set(&source, tags, &tag_value).unwrap();
        fs::set_permissions(&source, fs::Permissions::from_mode(0o640)).unwrap();
        let mtime = UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
        fs::File::open(&source)
            .unwrap()
            .set_modified(mtime)
            .unwrap();
        fs::create_dir(&dest).unwrap();
        let result = run_transfer(
            vec![source],
            &dest,
            false,
            &AtomicBool::new(false),
            std::time::Duration::ZERO,
            |_| {},
        );
        assert_eq!(result.completed.len(), 1);
        let copy = dest.join("tagged");
        assert_eq!(xattr::get(&copy, tags).unwrap(), Some(tag_value));
        assert_eq!(
            fs::metadata(&copy).unwrap().permissions().mode() & 0o777,
            0o640
        );
        assert_eq!(fs::metadata(&copy).unwrap().modified().unwrap(), mtime);
    }
}
