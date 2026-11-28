// The ask box, Control-Option-K: a small panel over whatever is on screen. It never makes Kestrel the front app and
// is kept out of screen pictures, so "what's this?" is about the app beneath it. Enter sends {"event": "ask"},
// Escape closes it, and the answer streams in through {"cmd": "box"}.
import AppKit

final class BoxPanel: NSPanel { override var canBecomeKey: Bool { true } }

@MainActor final class Box: NSObject, NSTextFieldDelegate {
  static let shared = Box()
  let panel = BoxPanel(contentRect: NSRect(x: 0, y: 0, width: 560, height: 60), styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView], backing: .buffered, defer: true)
  let field = NSTextField(), answer = NSTextField(wrappingLabelWithString: ""), bg = NSVisualEffectView()

  override init() {
    super.init()
    panel.titleVisibility = .hidden; panel.titlebarAppearsTransparent = true; panel.isMovableByWindowBackground = true
    panel.level = .floating; panel.sharingType = .none; panel.hidesOnDeactivate = false; panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    field.font = .systemFont(ofSize: 18); field.isBezeled = false; field.drawsBackground = false; field.focusRingType = .none; field.delegate = self
    answer.font = .systemFont(ofSize: 13); answer.isSelectable = true; answer.preferredMaxLayoutWidth = 528; answer.isHidden = true
    let stack = NSStackView(views: [field, answer]); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 10
    stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 14, right: 16); stack.translatesAutoresizingMaskIntoConstraints = false
    bg.material = .hudWindow; bg.state = .active; bg.addSubview(stack); panel.contentView = bg
    NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: bg.topAnchor), stack.leadingAnchor.constraint(equalTo: bg.leadingAnchor), stack.trailingAnchor.constraint(equalTo: bg.trailingAnchor), stack.bottomAnchor.constraint(equalTo: bg.bottomAnchor), field.widthAnchor.constraint(equalToConstant: 528)])
  }
  func toggle() { panel.isVisible ? panel.orderOut(nil) : open() }
  func open(hint: String = "Ask Kestrel about what’s on screen") {
    field.placeholderString = hint; field.stringValue = ""; show("")
    if let s = NSScreen.main { panel.setFrameTopLeftPoint(NSPoint(x: s.visibleFrame.midX - 280, y: s.visibleFrame.maxY - 140)) }
    panel.makeKeyAndOrderFront(nil); panel.makeFirstResponder(field)
  }
  /** Shows the answer so far, growing down from where the box is, never taller than 460 points. */
  func show(_ text: String) {
    answer.stringValue = String(text.prefix(4000)); answer.isHidden = text.isEmpty
    let top = panel.frame.maxY; var size = bg.fittingSize; size.width = 560; size.height = min(size.height, 460)
    panel.setContentSize(size); panel.setFrameTopLeftPoint(NSPoint(x: panel.frame.minX, y: top))
    if !text.isEmpty && !panel.isVisible { panel.orderFrontRegardless() }
  }
  func control(_ c: NSControl, textView: NSTextView, doCommandBy sel: Selector) -> Bool {
    if sel == #selector(NSResponder.cancelOperation(_:)) { panel.orderOut(nil); Overlay.shared.draw([], seconds: 0); return true } // and the ring, if any
    guard sel == #selector(NSResponder.insertNewline(_:)) else { return false }
    let text = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if !text.isEmpty { send(["event": "ask", "text": text]); show("Thinking…"); textView.selectAll(nil) }
    return true
  }
}
