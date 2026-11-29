// The companion: Kestrel's mark beside the pointer, with what Kestrel is doing. It sits in a small window of its
// own that the pointer's own move events reposition, so it moves with the pointer instead of chasing it. When
// Kestrel points at something, it glides there instead. Positions are global screen points, top-left origin.
import AppKit

let TEAL = NSColor(srgbRed: 0.18, green: 0.83, blue: 0.75, alpha: 1) // #2ed4bf

// The halo: a glowing blue ring with a white core, and a bright arc that sweeps round it while Kestrel works.
final class Mark: NSView {
  static let centre = CGPoint(x: 22, y: 22) // the mark's middle, from the window's top-left
  var label = "", phase = 0.0
  override var isFlipped: Bool { true }
  override func draw(_ dirty: NSRect) {
    let c = Mark.centre, arc = { (from: Double, to: Double) -> NSBezierPath in
      let p = NSBezierPath(); p.appendArc(withCenter: c, radius: 11, startAngle: from, endAngle: to); p.lineWidth = 3; p.lineCapStyle = .round; return p }
    NSGraphicsContext.saveGraphicsState()
    let glow = NSShadow(); glow.shadowBlurRadius = 9; glow.shadowColor = ACCENT; glow.set()
    ACCENT.setStroke(); arc(0, 360).stroke()
    NSGraphicsContext.restoreGraphicsState()
    for i in 0..<12 { // the sweep, brightest at its head
      let t = Double(i + 1) / 12, from = phase * 360 + t * 120
      (TEAL.blended(withFraction: 1 - t, of: ACCENT) ?? TEAL).withAlphaComponent(t).setStroke(); arc(from - 11, from).stroke()
    }
    NSColor.white.setFill(); NSBezierPath(ovalIn: NSRect(x: c.x - 2.5, y: c.y - 2.5, width: 5, height: 5)).fill()
    guard !label.isEmpty else { return }
    let s = NSAttributedString(string: String(label.prefix(80)), attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.white])
    let p = NSRect(x: c.x + 20, y: c.y - s.size().height / 2 - 4, width: s.size().width + 30, height: s.size().height + 8)
    NSColor(srgbRed: 0.07, green: 0.086, blue: 0.118, alpha: 0.92).setFill(); NSBezierPath(roundedRect: p, xRadius: p.height / 2, yRadius: p.height / 2).fill()
    TEAL.setFill(); NSBezierPath(ovalIn: NSRect(x: p.minX + 10, y: p.midY - 3, width: 6, height: 6)).fill()
    s.draw(at: NSPoint(x: p.minX + 21, y: p.minY + 4))
  }
}

@MainActor final class Companion {
  static let shared = Companion()
  let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 64), styleMask: .borderless, backing: .buffered, defer: false)
  let mark = Mark(frame: NSRect(x: 0, y: 0, width: 720, height: 64))
  var monitors: [Any] = [], gliding: CGPoint?, spin: Timer?

  init() {
    window.isOpaque = false; window.backgroundColor = .clear; window.hasShadow = false; window.ignoresMouseEvents = true; window.isReleasedWhenClosed = false
    window.level = .screenSaver; window.sharingType = SHARING; window.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
    window.contentView = mark
  }
  /** Follows the pointer (glide nil) or glides toward a point Kestrel is showing; nil hides it. */
  func update(label: String?, glide: CGPoint?) {
    guard let label else { monitors.forEach(NSEvent.removeMonitor); monitors = []; gliding = nil; spin?.invalidate(); spin = nil; window.orderOut(nil); return }
    if monitors.isEmpty {
      let moves: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
      let others: Any? = NSEvent.addGlobalMonitorForEvents(matching: moves) { _ in MainActor.assumeIsolated { Companion.shared.follow() } }
      let ours: Any? = NSEvent.addLocalMonitorForEvents(matching: moves) { e in MainActor.assumeIsolated { Companion.shared.follow() }; return e }
      monitors = [others, ours].compactMap { $0 } // other apps' moves, and moves over Kestrel's own windows
    }
    if mark.label != label { mark.label = label; mark.needsDisplay = true }
    if let g = glide {
      let at = gliding ?? top(window.frame.origin, height: window.frame.height)
      gliding = CGPoint(x: at.x + (g.x - at.x) * 0.25, y: at.y + (g.y - at.y) * 0.25); place(gliding!)
    } else { gliding = nil; follow() }
    window.orderFrontRegardless()
    if spin == nil { spin = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { _ in MainActor.assumeIsolated { let c = Companion.shared; c.follow(); c.mark.phase += 1.0 / 90; c.mark.needsDisplay = true } } } // follow() here too catches a pointer moved without an event (a warp)
  }
  func follow() {
    guard gliding == nil else { return }
    let m = NSEvent.mouseLocation; place(CGPoint(x: m.x + 16, y: flip(m.y) + 16))
  }
  // Cocoa counts y up from the bottom of the main screen; Kestrel counts it down from the top.
  func flip(_ y: CGFloat) -> CGFloat { (NSScreen.screens.first?.frame.height ?? 0) - y }
  func top(_ o: CGPoint, height: CGFloat) -> CGPoint { CGPoint(x: o.x + Mark.centre.x, y: flip(o.y + height) + Mark.centre.y) }
  func place(_ c: CGPoint) { window.setFrameTopLeftPoint(NSPoint(x: c.x - Mark.centre.x, y: flip(c.y - Mark.centre.y))) }
}
