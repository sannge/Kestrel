// What's on the screen: a picture of the display under the pointer (never Kestrel's own drawings), the front app,
// and the front window's controls from the Accessibility tree. Password boxes are listed but their text never read.
import AppKit
import ScreenCaptureKit

struct Front { let name: String, id: String, pid: pid_t, title: String
  var json: [String: Any] { ["name": name, "id": id, "pid": Int(pid), "title": title] } }

func attr(_ e: AXUIElement, _ name: String) -> AnyObject? { var v: AnyObject?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
func focusedWindow(_ pid: pid_t) -> AXUIElement? {
  let a = AXUIElementCreateApplication(pid); AXUIElementSetMessagingTimeout(a, 1)
  if let w = attr(a, kAXFocusedWindowAttribute) { return (w as! AXUIElement) }
  return (attr(a, kAXWindowsAttribute) as? [AXUIElement])?.first
}
func isSecure(_ e: AXUIElement) -> Bool { [attr(e, kAXRoleAttribute), attr(e, kAXSubroleAttribute)].contains { ($0 as? String) == "AXSecureTextField" } }
func frame(_ e: AXUIElement) -> CGRect? {
  guard let p = attr(e, kAXPositionAttribute), let s = attr(e, kAXSizeAttribute) else { return nil }
  var pt = CGPoint.zero, sz = CGSize.zero
  AXValueGetValue(p as! AXValue, .cgPoint, &pt); AXValueGetValue(s as! AXValue, .cgSize, &sz)
  return CGRect(origin: pt, size: sz)
}

@MainActor func front() -> Front {
  guard let a = NSWorkspace.shared.frontmostApplication else { return Front(name: "", id: "", pid: 0, title: "") }
  var title = focusedWindow(a.processIdentifier).flatMap { attr($0, kAXTitleAttribute) as? String }
  if title == nil, let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
    title = list.first { ($0[kCGWindowOwnerPID as String] as? Int) == Int(a.processIdentifier) && ($0[kCGWindowLayer as String] as? Int) == 0 }?[kCGWindowName as String] as? String
  }
  return Front(name: a.localizedName ?? "", id: a.bundleIdentifier ?? "", pid: a.processIdentifier, title: title ?? "")
}

let ROLES = ["AXButton": "button", "AXTextField": "text box", "AXTextArea": "text box", "AXSecureTextField": "text box", "AXCheckBox": "checkbox", "AXRadioButton": "option",
             "AXPopUpButton": "menu", "AXMenuButton": "menu", "AXComboBox": "combo box", "AXLink": "link", "AXMenuItem": "menu item", "AXTab": "tab", "AXSlider": "slider",
             "AXCell": "cell", "AXDisclosureTriangle": "disclosure", "AXIncrementor": "stepper", "AXSegment": "button"]
/** The last look's controls, so a step can press the very element the user approved. */
var refs: [String: AXUIElement] = [:]

@MainActor func controls(_ pid: pid_t, in bounds: CGRect) -> [[String: Any]] {
  refs = [:]
  guard AXIsProcessTrusted(), let win = focusedWindow(pid) else { return [] }
  var out: [[String: Any]] = [], stack: [(AXUIElement, Int)] = [(win, 0)], seen = 0
  while let item = stack.popLast(), out.count < 150, seen < 4000 {
    let (e, depth) = item; seen += 1
    let role = attr(e, kAXRoleAttribute) as? String ?? ""
    if let kind = ROLES[role], let f = frame(e), f.width > 1, f.height > 1, bounds.intersects(f) {
      let secure = isSecure(e)
      let label = [kAXTitleAttribute, kAXDescriptionAttribute, "AXPlaceholderValue", kAXHelpAttribute].lazy.compactMap { attr(e, $0) as? String }.first { !$0.isEmpty }
        ?? (secure ? "" : attr(e, kAXValueAttribute) as? String ?? "")
      if !label.isEmpty || kind == "text box" {
        let ref = "a\(out.count)"; refs[ref] = e
        out.append(["ref": ref, "role": kind, "label": String(label.prefix(120)), "frame": [f.minX, f.minY, f.width, f.height], "secure": secure])
      }
    }
    if depth < 30, let kids = attr(e, kAXChildrenAttribute) as? [AXUIElement] { stack.append(contentsOf: kids.reversed().map { ($0, depth + 1) }) }
  }
  return out
}

@MainActor func look(maxEdge: Double, wantControls: Bool) async throws -> [String: Any] {
  guard CGPreflightScreenCaptureAccess() else { throw Fail("Kestrel isn't allowed to see the screen yet: turn on Screen Recording for it in Kestrel's Settings, under Screen.") }
  let mouse = CGEvent(source: nil)?.location ?? .zero
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  guard let display = content.displays.first(where: { CGDisplayBounds($0.displayID).contains(mouse) }) ?? content.displays.first else { throw Fail("No screen found.") }
  let bounds = CGDisplayBounds(display.displayID), shrink = max(1, max(bounds.width, bounds.height) / maxEdge)
  let cfg = SCStreamConfiguration()
  cfg.width = Int(bounds.width / shrink); cfg.height = Int(bounds.height / shrink); cfg.showsCursor = false
  let filter = SCContentFilter(display: display, excludingWindows: content.windows.filter { $0.owningApplication?.processID == getpid() })
  let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
  let data = NSMutableData()
  guard let dest = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else { throw Fail("Couldn't save the picture.") }
  CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality as String: 0.7] as CFDictionary)
  guard CGImageDestinationFinalize(dest) else { throw Fail("Couldn't save the picture.") }
  let f = front()
  var out: [String: Any] = ["image": (data as Data).base64EncodedString(), "mime": "image/jpeg", "width": image.width, "height": image.height,
                            "origin": [bounds.minX, bounds.minY], "scale": bounds.width / Double(image.width), "app": f.json]
  if wantControls { out["controls"] = controls(f.pid, in: bounds) }
  return out
}
