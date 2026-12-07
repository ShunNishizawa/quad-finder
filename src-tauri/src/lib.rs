mod apps;
mod search;
mod mouse_nav;
mod fsops;
mod git;
mod icons;
mod open_external;
mod pasteboard;
mod preview;
mod tags;
mod transfer;
mod watch;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager, Wry,
};

/// 壁紙に選んだ画像を asset protocol で読めるように許可する
#[tauri::command]
fn allow_asset(app: AppHandle, path: String) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| e.to_string())
}

/// メニューバー。⌘W / ⌘T などはReact側で処理するため「ウインドウを閉じる」は入れない。
/// 「編集」メニューは入力欄でのコピー＆ペーストに必要。
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let app_menu = Submenu::with_items(
        app,
        "QuadFinder",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "設定…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "編集",
        true,
        &[
            // WKWebView のレスポンダーが先に ⌘Z を受け取るため、メニューから Web に通知する。
            &MenuItem::with_id(app, "undo", "取り消す", true, Some("CmdOrCtrl+Z"))?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "ウインドウ",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &window])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("fileicon", icons::serve)
        .menu(build_menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "settings" => {
                let _ = app.emit("open-settings", ());
            }
            "undo" => {
                let _ = app.emit("undo-shortcut", ());
            }
            _ => {}
        })
        // 起動直後の Opened は setup より先に届くことがある。
        .manage(open_external::PendingOpen::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            open_external::install_service(app.handle())?;
            mouse_nav::install(app.handle());
            let watchers = watch::Watchers::new(app.handle().clone())?;
            app.manage(watchers);
            app.manage(transfer::Jobs::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            allow_asset,
            search::search_files,
            git::git_status,
            fsops::list_dir,
            fsops::file_info,
            fsops::count_children,
            fsops::sidebar_locations,
            fsops::open_path,
            apps::apps_for_path,
            apps::installed_apps,
            apps::open_with,
            open_external::take_pending_open,
            fsops::reveal_in_finder,
            fsops::repo_relative_paths,
            fsops::copy_text,
            pasteboard::write_file_urls,
            pasteboard::read_file_urls,
            fsops::move_to_trash,
            transfer::copy_items,
            transfer::move_items,
            transfer::cancel_job,
            transfer::restore_items,
            fsops::create_folder,
            fsops::rename_item,
            tags::tagged_files,
            tags::set_tags,
            watch::watch_dir,
            watch::unwatch_dir,
            preview::read_text,
            preview::thumbnail,
            preview::quick_look,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                let paths = urls
                    .into_iter()
                    .filter(|url| url.scheme() == "file")
                    .filter_map(|url| url.to_file_path().ok());
                open_external::open_paths(app, paths);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
