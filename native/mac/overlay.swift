// Kestrel on top of the screen: a see-through, click-through layer on every display that never shows in screen
// pictures. It holds the buddy (a dot that follows the pointer, with what Kestrel is doing), the pointer Kestrel
// moves to show where something is, and the boxes, circles, arrows and labels it draws. Positions are global
// screen points, top-left origin, the same as the pictures' coordinates.
import AppKit

let ACCENT = NSColor(srgbRed: 0.145, green: 0.49, blue: 0.878, alpha: 1) // #257de0
// Only the README recording (scripts/overlay-demo.ts) sets this; Kestrel removes it before it starts the helper.
let SHARING: NSWindow.SharingType = ProcessInfo.processInfo.environment["KESTREL_DEMO_CAPTURE"] == "1" ? .readOnly : .none

final class Canvas: NSView {
  var origin = CGPoint.zero, shapes: [[String: Any]] = [], dot: CGPoint?, label = ""
  override var isFlipped: Bool { true }
  func local(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x - origin.x, y: y - origin.y) }

  func pill(_ text: String, at p: CGPoint) {
    let s = NSAttributedString(string: String(text.prefix(80)), attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.white])
    let r = NSRect(x: p.x, y: p.y, width: s.size().width + 18, height: s.size().height + 8)
    NSColor(white: 0.08, alpha: 0.88).setFill(); NSBezierPath(roundedRect: r, xRadius: r.height / 2, yRadius: r.height / 2).fill()
    s.draw(at: NSPoint(x: r.minX + 9, y: r.minY + 4))
  }
  override func draw(_ dirty: NSRect) {
    for s in shapes {
      let p = local(num(s["x"]) ?? 0, num(s["y"]) ?? 0), w = num(s["w"]) ?? 0, h = num(s["h"]) ?? 0, text = s["text"] as? String ?? ""
      let path = NSBezierPath(); path.lineWidth = 3; path.lineCapStyle = .round; path.lineJoinStyle = .round
      switch s["kind"] as? String ?? "" {
      case "box": path.appendRoundedRect(NSRect(x: p.x, y: p.y, width: w, height: h), xRadius: 6, yRadius: 6)
      case "circle": let r = max(w, h) > 0 ? NSRect(x: p.x, y: p.y, width: w, height: h) : NSRect(x: p.x - 28, y: p.y - 28, width: 56, height: 56); path.appendOval(in: r.insetBy(dx: -4, dy: -4))
      case "underline": path.move(to: p); path.line(to: CGPoint(x: p.x + w, y: p.y))
      case "arrow":
        let q = CGPoint(x: p.x + w, y: p.y + h), a = atan2(q.y - p.y, q.x - p.x)
        path.move(to: p); path.line(to: q)
        for d in [2.6, -2.6] { path.move(to: q); path.line(to: CGPoint(x: q.x + 14 * cos(a + d), y: q.y + 14 * sin(a + d))) }
      default: break
      }
      ACCENT.setStroke(); path.stroke() // set each time: drawing a label's text leaves the stroke colour white
      if !text.isEmpty { pill(text, at: CGPoint(x: p.x, y: max(0, p.y - 30))) }
    }
    guard let d = dot else { return }
    let p = local(d.x, d.y), r = NSRect(x: p.x - 7, y: p.y - 7, width: 14, height: 14)
    NSColor.white.setFill(); NSBezierPath(ovalIn: r.insetBy(dx: -2, dy: -2)).fill()
    ACCENT.setFill(); NSBezierPath(ovalIn: r).fill()
    if !label.isEmpty { pill(label, at: CGPoint(x: p.x + 14, y: p.y + 6)) }
  }
}

@MainActor final class Overlay {
  static let shared = Overlay()
  var layers: [(NSWindow, Canvas)] = [], shapes: [[String: Any]] = [], clearAt = Date.distantPast
  var buddyOn = false, buddyText = "", target: CGPoint?, targetLabel = "", targetUntil = Date.distantPast, dot: CGPoint?
  var timer: Timer?

  func start() {
    guard layers.isEmpty else { return }
    build()
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Overlay.shared.build() } }
  }
  func build() {
    for (w, _) in layers { w.orderOut(nil) }
    layers = NSScreen.screens.map { screen in
      let w = NSWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
      w.isOpaque = false; w.backgroundColor = .clear; w.hasShadow = false; w.ignoresMouseEvents = true; w.isReleasedWhenClosed = false
      w.level = .screenSaver; w.sharingType = SHARING; w.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
      let c = Canvas(frame: NSRect(origin: .zero, size: screen.frame.size))
      let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? CGMainDisplayID()
      c.origin = CGDisplayBounds(id).origin
      w.contentView = c; w.setFrame(screen.frame, display: false); w.orderFrontRegardless()
      return (w, c)
    }
  }
  func wake() { if timer == nil { timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { _ in MainActor.assumeIsolated { Overlay.shared.tick() } } } }

  func point(_ p: CGPoint, label: String, seconds: Double) { start(); target = p; targetLabel = label; targetUntil = Date().addingTimeInterval(seconds); wake() }
  func draw(_ s: [[String: Any]], seconds: Double) { start(); shapes = Array(s.prefix(12)); clearAt = Date().addingTimeInterval(seconds); wake() }
  func buddy(on: Bool, text: String) { start(); buddyOn = on; buddyText = text; wake() }

  func tick() {
    let now = Date(), pointing = now < targetUntil
    if now > clearAt { shapes = [] }
    let mouse = CGEvent(source: nil)?.location ?? .zero, goal = pointing ? target ?? mouse : CGPoint(x: mouse.x + 16, y: mouse.y + 16)
    dot = (buddyOn || pointing) ? dot.map { CGPoint(x: $0.x + (goal.x - $0.x) * 0.22, y: $0.y + (goal.y - $0.y) * 0.22) } ?? goal : nil
    for (_, c) in layers { c.shapes = shapes; c.dot = dot; c.label = pointing ? targetLabel : buddyText; c.needsDisplay = true }
    if dot == nil && shapes.isEmpty { timer?.invalidate(); timer = nil } // nothing left to show: stop until the next request
  }
}
