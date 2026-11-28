// Circle to ask: hold Control-Command and drag around something. Kestrel rings it, tells Kestrel where the ring
// is ({"event": "highlight"}, screen points from the top-left), and opens the ask box, so "what is this?" means
// that part. It reads the keyboard's state rather than its keys, so it needs no permission. While the two keys are
// held, a clear layer catches the drag so the app below doesn't get it; it is never in screen pictures.
import AppKit

final class Catcher: NSView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with e: NSEvent) { MainActor.assumeIsolated { Highlight.shared.add() } }
  override func mouseDragged(with e: NSEvent) { MainActor.assumeIsolated { Highlight.shared.add() } }
}

@MainActor final class Highlight {
  static let shared = Highlight()
  var panes: [NSWindow] = [], points: [CGPoint] = [], held = false, timer: Timer?

  func install() {
    guard timer == nil else { return }
    timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in MainActor.assumeIsolated { Highlight.shared.poll() } }
  }
  func poll() {
    let now = NSEvent.modifierFlags.intersection([.control, .command, .option, .shift]) == [.control, .command]
    guard now != held else { return }
    held = now; now ? begin() : end()
  }
  func begin() {
    points = []
    panes = NSScreen.screens.map { s in
      let w = NSWindow(contentRect: s.frame, styleMask: .borderless, backing: .buffered, defer: false)
      w.isOpaque = false; w.backgroundColor = NSColor(white: 0, alpha: 0.02); w.hasShadow = false; w.isReleasedWhenClosed = false
      w.level = .screenSaver; w.sharingType = .none; w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
      w.contentView = Catcher(); w.setFrame(s.frame, display: false); w.orderFrontRegardless(); return w
    }
    NSCursor.crosshair.push()
  }
  var bounds: CGRect { points.dropFirst().reduce(CGRect(origin: points[0], size: .zero)) { $0.union(CGRect(origin: $1, size: .zero)) } }
  func add() {
    points.append(CGEvent(source: nil)?.location ?? .zero) // global, top-left: the same points as the pictures
    let b = bounds; Overlay.shared.draw([["kind": "circle", "x": b.minX, "y": b.minY, "w": b.width, "h": b.height]], seconds: 120)
  }
  func end() {
    NSCursor.pop(); for w in panes { w.orderOut(nil) }; panes = []
    guard points.count > 2, bounds.width > 12 || bounds.height > 12 else { return }
    let b = bounds; send(["event": "highlight", "x": b.minX, "y": b.minY, "w": b.width, "h": b.height])
    Box.shared.open(hint: "Ask about the part you circled")
  }
}
