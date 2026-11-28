// Kestrel's screen helper for macOS. Kestrel starts it and sends one JSON request a line on stdin; each answer is
// one JSON line on stdout ({"id", "ok", "result" | "error"}), and events ({"event": "talk" | "open" | "quit" | "ask" | "heard"}) from its keys, menu, box and microphone.
// It decides nothing: Kestrel has already asked the user for every step it sends. Closing stdin ends it.
import AppKit

struct Fail: Error { let message: String; init(_ m: String) { message = m } }
let outLock = NSLock()
func send(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  outLock.lock(); FileHandle.standardOutput.write(data + Data([10])); outLock.unlock()
}
func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }

func access() -> [String: Any] {
  ["screen": CGPreflightScreenCaptureAccess(), "control": AXIsProcessTrusted(), "platform": "mac", "talkKey": "ctrl+alt+space"]
}
/** Shows Apple's own prompt and opens the right page of System Settings; the user turns it on there. */
func request(_ what: String) {
  let granted = what == "screen" ? CGRequestScreenCaptureAccess() : AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
  if !granted, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(what == "screen" ? "Privacy_ScreenCapture" : "Privacy_Accessibility")") { NSWorkspace.shared.open(url) }
}

@MainActor func handle(_ m: [String: Any]) async throws -> [String: Any] {
  switch m["cmd"] as? String ?? "" {
  case "hello": Hotkey.install(); Overlay.shared.start(); Tray.shared.install(); Highlight.shared.install(); return access()
  case "request": request(m["what"] as? String ?? ""); return access()
  case "front": return front().json
  case "look": return try await look(maxEdge: num(m["maxEdge"]) ?? 1568, wantControls: m["controls"] as? Bool ?? true)
  case "act": try await act(m); return [:]
  case "point":
    Overlay.shared.point(CGPoint(x: num(m["x"]) ?? 0, y: num(m["y"]) ?? 0), label: m["label"] as? String ?? "", seconds: num(m["seconds"]) ?? 5); return [:]
  case "draw": Overlay.shared.draw(m["shapes"] as? [[String: Any]] ?? [], seconds: num(m["seconds"]) ?? 10); return [:]
  case "listen":
    if m["on"] as? Bool ?? false { try await Listener.shared.start(wake: m["wake"] as? Bool ?? false) } else { Listener.shared.stop() }; return [:]
  case "say": await Speaker.shared.say(m["text"] as? String ?? ""); return [:]
  case "box": Box.shared.show(m["text"] as? String ?? ""); return [:]
  case "buddy": Overlay.shared.buddy(on: m["on"] as? Bool ?? false, text: m["text"] as? String ?? ""); return [:]
  default: throw Fail("Unknown request.")
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
Thread.detachNewThread {
  while let line = readLine() {
    guard let d = line.data(using: .utf8), let m = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { continue }
    let id = m["id"] ?? NSNull()
    Task { @MainActor in
      do { send(["id": id, "ok": true, "result": try await handle(m)]) }
      catch let f as Fail { send(["id": id, "ok": false, "error": f.message]) }
      catch { send(["id": id, "ok": false, "error": error.localizedDescription]) }
    }
  }
  Task { @MainActor in exit(0) } // Kestrel has gone
}
app.run()
