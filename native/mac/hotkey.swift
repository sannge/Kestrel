// The talk key, Control-Option-Space: tells Kestrel to bring up its window and start listening. Carbon's hot keys
// need no Accessibility permission, so this works from the first launch.
import Carbon

enum Hotkey {
  static var ref: EventHotKeyRef?
  static func install() {
    guard ref == nil else { return }
    var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in send(["event": "talk"]); return noErr }, 1, &spec, nil, nil)
    RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x4B53_5452), id: 1), GetApplicationEventTarget(), 0, &ref)
  }
}
