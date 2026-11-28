use crate::fsops::{make_entry, Entry};
use std::{path::Path, process::Command};

fn mdfind_args(query: &str, scope: Option<&str>) -> Vec<String> {
    let mut args = vec!["-name".to_owned(), query.to_owned()];
    if let Some(scope) = scope {
        args.extend(["-onlyin".to_owned(), scope.to_owned()]);
    }
    args
}

#[tauri::command]
pub async fn search_files(query: String, scope: Option<String>) -> Result<Vec<Entry>, String> {
    let query = query.trim().to_owned();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let out = Command::new("mdfind")
            .args(mdfind_args(&query, scope.as_deref()))
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).into_owned());
        }
        Ok(String::from_utf8_lossy(&out.stdout)
            .lines()
            .take(2000)
            .filter_map(|p| make_entry(Path::new(p)))
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn global_args() {
        assert_eq!(mdfind_args("日本語:%", None), vec!["-name", "日本語:%"]);
    }
    #[test]
    fn scoped_args() {
        assert_eq!(
            mdfind_args("a b", Some("/Users/a b")),
            vec!["-name", "a b", "-onlyin", "/Users/a b"]
        );
    }
}
