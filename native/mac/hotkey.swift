// The keys, all Control-Option: Space to talk, K for the ask box, S to show the window, Escape to stop what Kestrel is doing. Carbon's hot keys need no
// Accessibility permission, so they work from the first launch.
import Carbon

enum Hotkey {
  static var refs: [EventHotKeyRef?] = []
  static func install() {
    guard refs.isEmpty else { return }
    var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, ev, _ in
      var key = EventHotKeyID()
      GetEventParameter(ev, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &key)
      switch key.id { case 2: Task { @MainActor in Box.shared.toggle() }; case 3: send(["event": "open"]); case 4: send(["event": "stop"]); default: send(["event": "talk"]) }
      return noErr
    }, 1, &spec, nil, nil)
    for (id, code) in [(1, kVK_Space), (2, kVK_ANSI_K), (3, kVK_ANSI_S), (4, kVK_Escape)] {
      var ref: EventHotKeyRef?
      RegisterEventHotKey(UInt32(code), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4B53_5452), id: UInt32(id)), GetApplicationEventTarget(), 0, &ref)
      refs.append(ref)
    }
  }
}
