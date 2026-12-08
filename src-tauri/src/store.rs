//! 包装层自己落盘的数据文件：放在哪、怎么读、怎么原子写。
//!
//! - 一共四份，路径都经 [`path`]，文件名由用它的模块定：功能设置 `feature-settings.json`（settings.rs）、
//!   划词标记 `practice-marks.json`（marks.rs）、已看过的版本号 `seen-version`（update.rs）、
//!   工具栏收起状态 `toolbar-state`（toolbar.rs）。窗口位置不归这里，那份由 tauri-plugin-window-state 自己写（window_fit.rs）。
//! - 正式版的数据文件就在应用数据目录里。已经装了正式版的用户，这四份文件的位置和格式都不能变，不然升级就丢状态。
//! - debug 构建（`pnpm dev`）和正式版用同一个 identifier、同一个应用数据目录，又允许同时开着；
//!   两份进程各自拿内存副本整份写回，会互相盖掉。所以 debug 构建的数据文件放在 `dev/` 子目录，和正式版完全隔离。
//!   （同一版本内是单实例，不做跨进程锁。）
//! - 写入：同目录独占创建一个唯一名字的临时文件，写完改名。改名是原子的，读的一方要么看到旧文件，要么看到新文件；
//!   两次写入也不会抢同一个临时文件。
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::Manager;

/// 数据文件 `name` 的路径：正式版在应用数据目录里，debug 构建在它下面的 `dev/` 里。
pub fn path(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|base| path_in(base, cfg!(debug_assertions), name))
}

/// [`path`] 除去取应用数据目录的那一步：`base` 是应用数据目录。
pub(crate) fn path_in(base: PathBuf, debug: bool, name: &str) -> PathBuf {
    scoped(base, debug).join(name)
}

fn scoped(base: PathBuf, debug: bool) -> PathBuf {
    if debug { base.join("dev") } else { base }
}

/// 读整个文件；读不到、或比 `max` 字节大（不是包装层写出来的）都当没有。
pub fn read_capped(path: &Path, max: usize) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(max as u64 + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() > max {
        return None;
    }
    String::from_utf8(bytes).ok()
}

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 先写同目录下独占创建的临时文件（`.<文件名>.<进程号>.<序号>.tmp`），再改名成 `path`。
pub fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| std::io::Error::other("没有上级目录"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| std::io::Error::other("文件名不对"))?;
    std::fs::create_dir_all(parent)?;
    let (pending, mut file) = loop {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let pending = parent.join(format!(".{name}.{}.{seq}.tmp", std::process::id()));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&pending)
        {
            Ok(file) => break (pending, file),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let written = file
        .write_all(bytes)
        .and_then(|()| file.sync_all())
        .and_then(|()| {
            drop(file);
            std::fs::rename(&pending, path)
        });
    if written.is_err() {
        let _ = std::fs::remove_file(&pending);
    }
    written
}

#[cfg(test)]
pub(crate) fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("fenbi-store-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[cfg(test)]
mod tests;
