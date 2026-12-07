// 把窗口收进显示器工作区（#9）。
//
// window-state 插件按记录原样恢复尺寸，不看当前屏幕多大；默认尺寸 1180×880
// 在 1024×768 这种小屏上取消最大化后也会跑出屏幕。这里只做几何计算，
// 全部用物理像素，调用方负责读写真实窗口。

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
