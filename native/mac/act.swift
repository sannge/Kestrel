// One step in the front app: press or click, type, fill a box, keys or scroll. Before acting it checks again that
// the app Kestrel looked at (and the user said yes for) is still in front and isn't one it must never touch, and
// it never types into a password box.
import AppKit

let KEYCODES: [String: CGKeyCode] = ["a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
  "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37,
  "j": 38, "k": 40, "n": 45, "m": 46, "return": 36, "enter": 36, "tab": 48, "space": 49, "backspace": 51, "escape": 53, "delete": 117, "home": 115,
  "pageup": 116, "end": 119, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96,
  "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111]

func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }
func move(_ p: CGPoint) { post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)) }
func click(_ p: CGPoint, right: Bool = false, count: Int = 1) {
  move(p); usleep(40_000)
  let (down, up, button): (CGEventType, CGEventType, CGMouseButton) = right ? (.rightMouseDown, .rightMouseUp, .right) : (.leftMouseDown, .leftMouseUp, .left)
  for n in 1...count { for t in [down, up] {
    let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: button)
    e?.setIntegerValueField(.mouseEventClickState, value: Int64(n)); post(e)
  } }
}
func type(_ s: String) {
  let units = Array(s.utf16)
  for start in stride(from: 0, to: units.count, by: 16) {
    let chunk = Array(units[start..<min(start + 16, units.count)])
    for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down); e?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk); post(e) }
    usleep(10_000)
  }
}
@discardableResult func key(_ combo: String) -> Bool {
  var flags: CGEventFlags = [], code: CGKeyCode?
  for part in combo.lowercased().split(separator: "+").map(String.init) {
    switch part {
    case "cmd", "win": flags.insert(.maskCommand)
    case "ctrl": flags.insert(.maskControl)
    case "alt", "opt": flags.insert(.maskAlternate)
    case "shift": flags.insert(.maskShift)
    default: code = KEYCODES[part]
    }
  }
  guard let code else { return false }
  for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down); e?.flags = flags; post(e) }
  return true
}
func focusedIsSecure() -> Bool { attr(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute).map { isSecure($0 as! AXUIElement) } ?? false }

@MainActor func act(_ m: [String: Any]) async throws {
  guard AXIsProcessTrusted() else { throw Fail("Kestrel isn't allowed to use the screen yet: turn on Accessibility for it in Kestrel's Settings, under Screen.") }
  let f = front(), deny = Set((m["deny"] as? [String] ?? []).map { $0.lowercased() })
  if [f.name, f.id, f.title].contains(where: { deny.contains($0.trimmingCharacters(in: .whitespaces).lowercased()) }) { throw Fail("\(f.name) is in front now, and Kestrel never touches it, so nothing was done.") }
  if let pid = num(m["pid"]), Int32(pid) != f.pid { throw Fail("A different window came to the front (\(f.name)), so nothing was done.") }
  let action = m["action"] as? String ?? "", el = (m["ref"] as? String).flatMap { refs[$0] }
  let at: CGPoint? = num(m["x"]).flatMap { x in num(m["y"]).map { CGPoint(x: x, y: $0) } }
  let pause = { try await Task.sleep(nanoseconds: 150_000_000) }
  switch action {
  case "click", "double_click", "right_click":
    if action == "click", let el, AXUIElementPerformAction(el, kAXPressAction as CFString) == .success { return }
    guard let at else { throw Fail("There's no place to click.") }
    click(at, right: action == "right_click", count: action == "double_click" ? 2 : 1)
  case "type", "fill":
    guard let text = m["text"] as? String, !text.isEmpty else { throw Fail("There's no text to type.") }
    if let el, isSecure(el) { throw Fail("That's a password box: typing passwords is yours to do.") }
    if action == "fill", let el, AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, text as CFString) == .success { return }
    if let at { click(at); try await pause() }
    if focusedIsSecure() { throw Fail("A password box has the focus: typing passwords is yours to do.") }
    if action == "fill" { key("cmd+a"); try await pause() }
    type(text)
  case "key":
    guard let k = m["keys"] as? String, key(k) else { throw Fail("Those keys aren't ones Kestrel knows.") }
  case "scroll":
    if let at { move(at); try await pause() }
    post(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(-(num(m["dy"]) ?? 0)), wheel2: Int32(-(num(m["dx"]) ?? 0)), wheel3: 0))
  default: throw Fail("Unknown step.")
  }
}
