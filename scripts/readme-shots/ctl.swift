// 截图辅助（run.mjs 用，common.mjs 按需编译）：查窗口、拉前台、移动真鼠标、读当前前台进程和用户空闲时间。
// 坐标都是全局点（左上原点）。
import AppKit
let a = CommandLine.arguments
func num(_ i: Int) -> Double { Double(a[i])! }
switch a[1] {
case "win":  // 进程最高的普通窗口：号 x y w h
  let pid = Int32(a[2])!
  let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
  var best: (Int, CGRect)? = nil
  for w in list where (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid && (w[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 {
    let b = w[kCGWindowBounds as String] as! [String: Any]
    let r = CGRect(x: (b["X"] as! NSNumber).doubleValue, y: (b["Y"] as! NSNumber).doubleValue, width: (b["Width"] as! NSNumber).doubleValue, height: (b["Height"] as! NSNumber).doubleValue)
    if best == nil || r.height > best!.1.height { best = ((w[kCGWindowNumber as String] as! NSNumber).intValue, r) }
  }
  if let (n, r) = best { print(n, Int(r.minX), Int(r.minY), Int(r.width), Int(r.height)) } else { print("none") }
case "front":
  _ = NSRunningApplication(processIdentifier: Int32(a[2])!)?.activate(options: [.activateAllWindows])
  Thread.sleep(forTimeInterval: 0.5)
  print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)
case "frontpid":
  print(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)
case "pos":
  let p = CGEvent(source: nil)!.location; print(Int(p.x), Int(p.y))
case "move":
  let p = CGPoint(x: num(2), y: num(3))
  CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap)
case "idle":  // 用户多少秒没动键鼠
  print(Int(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)))
case "name":
  print(NSRunningApplication(processIdentifier: Int32(a[2])!)?.localizedName ?? "")
default: print("?")
}
