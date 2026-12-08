//! 窗口摆放：记住主窗口的尺寸、位置和是否最大化，下次启动时先收进显示器工作区再摆上（#9）。
//!
//! - 保存交给 tauri-plugin-window-state（[`state_plugin`]），只记尺寸、位置和是否最大化。
//! - 恢复不用插件自己的：它按记录原样恢复，不看屏幕大小，换到小屏、拔掉外接屏之后窗口会跑出屏幕；
//!   而且它的恢复和建窗不同步，事后读回来再收会读到旧尺寸。所以让插件跳过恢复，
//!   [`build_hidden`] 自己读插件的记录文件，算好一次设上。没有记录（首次启动）就最大化；
//!   默认尺寸 1180×880 在 1024×768 这种小屏上取消最大化后也会跑出屏幕，所以同样先收进工作区。
//! - 后半段（[`place`] 起）只做几何计算，全部用物理像素，不碰真实窗口；测试测它和记录文件的解析。
use tauri::{Manager, PhysicalPosition, PhysicalSize, Runtime};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

/// 内容区最小尺寸（逻辑像素）。
const MIN_INNER_SIZE: (f64, f64) = (900.0, 640.0);

/// 窗口状态里只记尺寸、位置和是否最大化。不记全屏 / 可见 / 边框：
/// 这些由代码决定，不该被上一次运行的状态覆盖。
const WINDOW_STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED);

/// 窗口状态插件：只管保存。`label` 这扇窗口的恢复由 [`build_hidden`] 自己做（要先收进工作区）。
pub fn state_plugin<R: Runtime>(label: &str) -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_window_state::Builder::new()
        .with_state_flags(WINDOW_STATE_FLAGS)
        .skip_initial_state(label)
        .build()
}

/// 建主窗口并摆好，先不显示：读上次的记录，隐藏着建窗，再按记录收进工作区设上、该最大化的最大化。
/// 调用方加好 WebView 后再显示，不会先闪一下默认大小。
///
/// 不用 `.fullscreen(true)`：Windows / Linux 上那是无边框盖住任务栏，
/// 没有最小化和关闭按钮，和 macOS 的"全屏 Space"完全不是一回事。
pub fn build_hidden(
    app: &tauri::AppHandle,
    label: &str,
    title: &str,
    inner_size: (f64, f64),
) -> tauri::Result<tauri::Window> {
    let saved = read_saved_window_state(app, label);
    let window = tauri::WindowBuilder::new(app, label)
        .title(title)
        .inner_size(inner_size.0, inner_size.1)
        .min_inner_size(MIN_INNER_SIZE.0, MIN_INNER_SIZE.1)
        .visible(false)
        .build()?;
    place_window(&window, saved)?;
    Ok(window)
}

/// 按上次的记录摆放窗口，并收进显示器工作区，该最大化的再最大化。
/// 记录为最大化时也收"普通尺寸"：用户一取消最大化，回到的就是收好的那个。
fn place_window(window: &tauri::Window, saved: Option<Saved>) -> tauri::Result<()> {
    let to_rect = |r: &tauri::PhysicalRect<i32, u32>| Rect {
        x: r.position.x,
        y: r.position.y,
        width: r.size.width,
        height: r.size.height,
    };
    let work_areas: Vec<_> = window
        .available_monitors()?
        .iter()
        .map(|m| to_rect(m.work_area()))
        .collect();
    let primary = window.primary_monitor()?.map(|m| to_rect(m.work_area()));
    let pos = window.outer_position()?;
    let outer = window.outer_size()?;
    let inner = window.inner_size()?;
    let scale = window.scale_factor()?;
    let placement = place(
        saved,
        Rect {
            x: pos.x,
            y: pos.y,
            width: outer.width,
            height: outer.height,
        },
        (
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        ),
        (
            (MIN_INNER_SIZE.0 * scale).round() as u32,
            (MIN_INNER_SIZE.1 * scale).round() as u32,
        ),
        &work_areas,
        primary,
    );
    if let Some(f) = placement.fitted {
        window.set_size(PhysicalSize::new(f.inner_width, f.inner_height))?;
        window.set_position(PhysicalPosition::new(f.x, f.y))?;
    }
    if placement.maximize {
        window.maximize()?;
    }
    Ok(())
}

/// 读窗口状态插件上次存的记录。没有记录就是首次启动。
fn read_saved_window_state(app: &tauri::AppHandle, label: &str) -> Option<Saved> {
    let dir = app.path().app_config_dir().ok()?;
    let json = std::fs::read_to_string(dir.join(app.filename())).ok()?;
    parse_saved_window_state(&json, label)
}

/// 解析插件的记录文件（格式属于钉死的 tauri-plugin-window-state 2.4.0）。
/// 插件给从没存过的窗口写全 0 的默认记录，宽高为 0 的当作没有记录。
fn parse_saved_window_state(json: &str, label: &str) -> Option<Saved> {
    let state: serde_json::Value = serde_json::from_str(json).ok()?;
    let w = state.get(label)?;
    let int = |key: &str| w.get(key).and_then(serde_json::Value::as_i64);
    let maximized = w.get("maximized")?.as_bool()?;
    // 最大化时插件把普通状态的位置记在 prev_x / prev_y
    let (x, y) = if maximized {
        (int("prev_x")?, int("prev_y")?)
    } else {
        (int("x")?, int("y")?)
    };
    let width = u32::try_from(int("width")?).ok().filter(|v| *v > 0)?;
    let height = u32::try_from(int("height")?).ok().filter(|v| *v > 0)?;
    Some(Saved {
        x: i32::try_from(x).ok()?,
        y: i32::try_from(y).ok()?,
        width,
        height,
        maximized,
    })
}

// ── 几何计算 ────────────────────────────────────────

/// 物理像素矩形：左上角 + 尺寸。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// 收进工作区后的结果：整窗左上角位置 + **内容区**尺寸（`set_size` 设的是内容区）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fitted {
    pub x: i32,
    pub y: i32,
    pub inner_width: u32,
    pub inner_height: u32,
}

/// `outer` 是整窗矩形（含边框标题栏），`decor` 是整窗减内容区的差值，
/// `min_inner` 是内容区最小尺寸。整窗比工作区大就缩小（不小于最小尺寸），
/// 越界就推回工作区；本来就在里面的原样返回。
pub fn fit_to_work_area(
    work: Rect,
    outer: Rect,
    decor: (u32, u32),
    min_inner: (u32, u32),
) -> Fitted {
    let (dw, dh) = decor;
    let width = outer.width.min(work.width).max(min_inner.0 + dw);
    let height = outer.height.min(work.height).max(min_inner.1 + dh);
    Fitted {
        x: clamp_axis(outer.x, width, work.x, work.width),
        y: clamp_axis(outer.y, height, work.y, work.height),
        inner_width: width - dw,
        inner_height: height - dh,
    }
}

/// 窗口状态插件上次存的记录：整窗位置 + 内容区尺寸 + 是否最大化。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Saved {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// 建窗后怎么摆：普通状态的位置尺寸（拿不到任何显示器时为空），以及要不要最大化。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    pub fitted: Option<Fitted>,
    pub maximize: bool,
}

/// 有记录就按记录摆，没有（首次启动）就用默认窗口并最大化；两种都先收进工作区。
/// 记录落在哪块显示器的工作区就收进哪块，哪块都不沾（外接屏拔了）就回主屏。
pub fn place(
    saved: Option<Saved>,
    default_outer: Rect,
    decor: (u32, u32),
    min_inner: (u32, u32),
    work_areas: &[Rect],
    primary: Option<Rect>,
) -> Placement {
    let desired = saved.map_or(default_outer, |s| Rect {
        x: s.x,
        y: s.y,
        width: s.width + decor.0,
        height: s.height + decor.1,
    });
    let area = work_areas
        .iter()
        .copied()
        .find(|a| overlaps(*a, desired))
        .or(primary)
        .or_else(|| work_areas.first().copied());
    Placement {
        fitted: area.map(|a| fit_to_work_area(a, desired, decor, min_inner)),
        maximize: saved.is_none_or(|s| s.maximized),
    }
}

fn overlaps(a: Rect, b: Rect) -> bool {
    let (a_right, a_bottom) = (a.x + a.width as i32, a.y + a.height as i32);
    let (b_right, b_bottom) = (b.x + b.width as i32, b.y + b.height as i32);
    a.x < b_right && b.x < a_right && a.y < b_bottom && b.y < a_bottom
}

/// 一条轴上把 [pos, pos+len) 推进 [start, start+span)；放不下时贴住起点，保证标题栏可见。
fn clamp_axis(pos: i32, len: u32, start: i32, span: u32) -> i32 {
    let max = start + span as i32 - len as i32;
    if max < start {
        start
    } else {
        pos.clamp(start, max)
    }
}

#[cfg(test)]
mod tests;
