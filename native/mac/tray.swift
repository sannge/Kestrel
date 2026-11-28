// Kestrel in the menu bar, so it keeps running (reminders, the talk key) after its window is closed.
import AppKit

@MainActor final class Tray: NSObject {
  static let shared = Tray()
  var item: NSStatusItem?
  func install() {
    guard item == nil else { return }
    let i = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength), menu = NSMenu()
    if let img = NSImage(systemSymbolName: "bird", accessibilityDescription: "Kestrel") { img.isTemplate = true; i.button?.image = img } else { i.button?.title = "K" }
    for (title, event) in [("Open Kestrel", "open"), ("Talk (⌃⌥Space)", "talk"), ("-", ""), ("Quit Kestrel", "quit")] {
      if title == "-" { menu.addItem(.separator()); continue }
      let m = NSMenuItem(title: title, action: #selector(fire(_:)), keyEquivalent: ""); m.target = self; m.representedObject = event; menu.addItem(m)
    }
    i.menu = menu; item = i
  }
  @objc func fire(_ m: NSMenuItem) { send(["event": m.representedObject as? String ?? ""]) }
}
