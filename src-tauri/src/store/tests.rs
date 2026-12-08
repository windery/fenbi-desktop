use super::*;

#[test]
fn debug_and_release_builds_never_share_a_data_file() {
    let base = PathBuf::from("/data/com.fenbi.wrapper");
    let release = scoped(base.clone(), false);
    let debug = scoped(base.clone(), true);
    assert_eq!(release, base);
    assert_ne!(debug, release);
    for file in ["feature-settings.json", "practice-marks.json"] {
        assert_ne!(debug.join(file), release.join(file));
        assert!(!debug.join(file).starts_with(release.join(file)), "{file}");
    }
}

#[test]
fn temp_files_are_unique_siblings_and_leave_nothing_behind() {
    let dir = temp_dir("atomic");
    let path = dir.join("practice-marks.json");
    // 有人（另一份进程）留了一个看起来一样的临时文件：独占创建不会去写它。
    std::fs::create_dir_all(&dir).unwrap();
    let squatter = dir.join(format!(
        ".practice-marks.json.{}.{}.tmp",
        std::process::id(),
        TEMP_SEQ.load(Ordering::Relaxed)
    ));
    std::fs::write(&squatter, b"other").unwrap();

    write_atomically(&path, b"one").unwrap();
    write_atomically(&path, b"two").unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"two");
    assert_eq!(
        std::fs::read(&squatter).unwrap(),
        b"other",
        "别人的临时文件不动"
    );
    let mut left: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(
        left,
        vec![
            squatter.file_name().unwrap().to_str().unwrap().to_string(),
            "practice-marks.json".to_string()
        ]
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_failed_rename_keeps_the_old_file_and_cleans_up() {
    let dir = temp_dir("rename-fails");
    // 目标是个非空目录：改名一定失败。
    let path = dir.join("practice-marks.json");
    std::fs::create_dir_all(path.join("blocker")).unwrap();
    assert!(write_atomically(&path, b"new").is_err());
    let left: Vec<_> = std::fs::read_dir(&dir).unwrap().collect();
    assert_eq!(left.len(), 1, "临时文件要删掉");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn oversized_files_read_as_missing() {
    let dir = temp_dir("capped");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("f.json");
    std::fs::write(&path, b"12345").unwrap();
    assert_eq!(read_capped(&path, 5).as_deref(), Some("12345"));
    assert_eq!(read_capped(&path, 4), None);
    assert_eq!(read_capped(&dir.join("missing"), 4), None);
    let _ = std::fs::remove_dir_all(dir);
}
