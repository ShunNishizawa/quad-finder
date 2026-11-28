//! Finderタグ（com.apple.metadata:_kMDItemUserTags）の読み書き

use crate::fsops::{make_entry, Entry};
use serde::{Deserialize, Serialize};
use std::{io::Cursor, path::Path, process::Command};

const TAG_KEY: &str = "com.apple.metadata:_kMDItemUserTags";

/// color: 0=なし 1=グレイ 2=グリーン 3=パープル 4=ブルー 5=イエロー 6=レッド 7=オレンジ
#[derive(Serialize, Deserialize, Clone)]
pub struct Tag {
    pub name: String,
    pub color: u8,
}

fn parse_tag(s: &str) -> Tag {
    match s.split_once('\n') {
        Some((n, c)) => Tag {
            name: n.to_string(),
            color: c.trim().parse().unwrap_or(0),
        },
        None => Tag {
            name: s.to_string(),
            color: 0,
        },
    }
}

pub fn read_tags(path: &Path) -> Vec<Tag> {
    let Ok(Some(data)) = xattr::get(path, TAG_KEY) else {
        return vec![];
    };
    let Ok(v) = plist::Value::from_reader(Cursor::new(data)) else {
        return vec![];
    };
    v.as_array()
        .map(|arr| arr.iter().filter_map(|x| x.as_string()).map(parse_tag).collect())
        .unwrap_or_default()
}

#[tauri::command]
pub fn set_tags(path: String, tags: Vec<Tag>) -> Result<(), String> {
    if tags.is_empty() {
        let _ = xattr::remove(&path, TAG_KEY);
        return Ok(());
    }
    let arr = plist::Value::Array(
        tags.iter()
            .map(|t| plist::Value::String(format!("{}\n{}", t.name, t.color)))
            .collect(),
    );
    let mut buf = Vec::new();
    arr.to_writer_binary(&mut buf).map_err(|e| e.to_string())?;
    xattr::set(&path, TAG_KEY, &buf).map_err(|e| e.to_string())
}

/// Spotlightで指定タグの付いたファイルを検索
#[tauri::command]
pub async fn tagged_files(tag: String) -> Result<Vec<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let escaped = tag.replace('\\', "\\\\").replace('\'', "\\'");
        let out = Command::new("mdfind")
            .arg(format!("kMDItemUserTags == '{escaped}'"))
            .output()
            .map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&out.stdout)
            .lines()
            .take(2000)
            .filter_map(|l| make_entry(Path::new(l)))
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}
