use super::*;

// Windows 11 虚拟机实测：屏幕 1024×768，任务栏占掉底部 48，边框+标题栏 16×39
const WORK: Rect = Rect {
    x: 0,
    y: 0,
    width: 1024,
    height: 720,
};
const DECOR: (u32, u32) = (16, 39);
const MIN: (u32, u32) = (900, 640);

fn outer(x: i32, y: i32, width: u32, height: u32) -> Rect {
    Rect {
        x,
        y,
        width,
        height,
    }
}

#[test]
fn oversized_default_window_shrinks_into_the_work_area() {
    // 默认内容区 1180×880 → 整窗 1196×919，比整块屏幕都大
    let fitted = fit_to_work_area(WORK, outer(0, 0, 1196, 919), DECOR, MIN);
    assert_eq!(
        fitted,
        Fitted {
            x: 0,
            y: 0,
            inner_width: 1008,
            inner_height: 681
        }
    );
}

#[test]
fn window_hanging_off_the_bottom_right_is_pushed_back() {
    // 实测复现：(100,80) 起 1000×700，右边超出屏幕、底边压在任务栏下
    let fitted = fit_to_work_area(WORK, outer(100, 80, 1000, 700), DECOR, MIN);
    assert_eq!(
        fitted,
        Fitted {
            x: 24,
            y: 20,
            inner_width: 984,
            inner_height: 661
        }
    );
}

#[test]
fn window_left_on_a_disconnected_monitor_comes_back() {
    // 记录的位置在拔掉的外接屏上（主屏右边）
    let fitted = fit_to_work_area(WORK, outer(2500, 300, 950, 700), DECOR, MIN);
    assert_eq!(
        fitted,
        Fitted {
            x: 74,
            y: 20,
            inner_width: 934,
            inner_height: 661
        }
    );
}

#[test]
fn window_already_inside_is_untouched() {
    let fitted = fit_to_work_area(WORK, outer(10, 10, 950, 690), DECOR, MIN);
    assert_eq!(
        fitted,
        Fitted {
            x: 10,
            y: 10,
            inner_width: 934,
            inner_height: 651
        }
    );
}

fn saved(x: i32, y: i32, width: u32, height: u32, maximized: bool) -> Saved {
    Saved {
        x,
        y,
        width,
        height,
        maximized,
    }
}

#[test]
fn first_launch_fits_the_default_window_then_maximizes() {
    // 首次启动：取消最大化后回到的普通尺寸也必须在屏幕里
    let p = place(
        None,
        outer(0, 0, 1196, 919),
        DECOR,
        MIN,
        &[WORK],
        Some(WORK),
    );
    assert!(p.maximize);
    assert_eq!(
        p.fitted.map(|f| (f.inner_width, f.inner_height)),
        Some((1008, 681))
    );
}

#[test]
fn record_on_an_unplugged_monitor_lands_on_the_primary_one() {
    // 外接屏在主屏右边，记录在外接屏上；现在只剩主屏
    let p = place(
        Some(saved(3000, 200, 1600, 1000, false)),
        outer(0, 0, 1196, 919),
        DECOR,
        MIN,
        &[WORK],
        Some(WORK),
    );
    assert!(!p.maximize);
    let f = p.fitted.unwrap();
    assert_eq!((f.x, f.y, f.inner_width, f.inner_height), (0, 0, 1008, 681));
}

#[test]
fn record_on_the_second_monitor_stays_there() {
    let second = Rect {
        x: 1024,
        y: 0,
        width: 1920,
        height: 1040,
    };
    let p = place(
        Some(saved(1200, 100, 1000, 700, false)),
        outer(0, 0, 1196, 919),
        DECOR,
        MIN,
        &[WORK, second],
        Some(WORK),
    );
    let f = p.fitted.unwrap();
    assert_eq!(
        (f.x, f.y, f.inner_width, f.inner_height),
        (1200, 100, 1000, 700)
    );
}

#[test]
fn maximized_record_is_maximized_again() {
    let p = place(
        Some(saved(4, 66, 1000, 700, true)),
        outer(0, 0, 1196, 919),
        DECOR,
        MIN,
        &[WORK],
        Some(WORK),
    );
    assert!(p.maximize);
}

#[test]
fn min_size_wins_over_a_tiny_work_area_and_title_bar_stays_reachable() {
    // 工作区比最小窗口还小：保持最小尺寸，贴住左上角，标题栏不跑出屏幕
    let tiny = Rect {
        x: 0,
        y: 0,
        width: 800,
        height: 600,
    };
    let fitted = fit_to_work_area(tiny, outer(50, 50, 1196, 919), DECOR, MIN);
    assert_eq!(
        fitted,
        Fitted {
            x: 0,
            y: 0,
            inner_width: 900,
            inner_height: 640
        }
    );
}

#[test]
fn saved_window_state_is_read_from_the_plugin_file() {
    // Windows 虚拟机里插件实际写出的记录
    let json = r#"{"main":{"width":984,"height":661,"x":100,"y":80,"prev_x":100,"prev_y":80,"maximized":false,"visible":true,"decorated":true,"fullscreen":false}}"#;
    assert_eq!(
        parse_saved_window_state(json, "main"),
        Some(Saved {
            x: 100,
            y: 80,
            width: 984,
            height: 661,
            maximized: false
        })
    );
}

#[test]
fn maximized_record_uses_the_previous_position() {
    let json = r#"{"main":{"width":2360,"height":1760,"x":0,"y":66,"prev_x":4,"prev_y":66,"maximized":true}}"#;
    assert_eq!(
        parse_saved_window_state(json, "main"),
        Some(Saved {
            x: 4,
            y: 66,
            width: 2360,
            height: 1760,
            maximized: true
        })
    );
}

#[test]
fn empty_or_broken_records_count_as_first_launch() {
    let zeros =
        r#"{"main":{"width":0,"height":0,"x":0,"y":0,"prev_x":0,"prev_y":0,"maximized":false}}"#;
    assert_eq!(parse_saved_window_state(zeros, "main"), None);
    assert_eq!(parse_saved_window_state(r#"{"other":{}}"#, "main"), None);
    assert_eq!(parse_saved_window_state("not json", "main"), None);
}
