// One step in the front app: press or click, type, fill a box, keys or scroll. Before acting it checks again that
// the app Kestrel looked at (and the user said yes for) is still in front and isn't one it must never touch, and
// it never types into a password box. Windows itself stops it reaching apps running as administrator.
using System;
using System.Collections.Generic;
using System.Threading;
using System.Windows.Automation;

static class Act {
  static readonly Dictionary<string, ushort> Keys = new Dictionary<string, ushort> {
    { "enter", 0x0D }, { "return", 0x0D }, { "tab", 0x09 }, { "escape", 0x1B }, { "space", 0x20 }, { "backspace", 0x08 }, { "delete", 0x2E }, { "home", 0x24 }, { "end", 0x23 },
    { "pageup", 0x21 }, { "pagedown", 0x22 }, { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 },
  };
  static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28 };
  const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;

  static void Click(int x, int y, bool right, int count) {
    Native.SetCursorPos(x, y); Thread.Sleep(40);
    for (int n = 0; n < count; n++) Native.Send(Native.Mouse(right ? 0x8u : 0x2u, 0), Native.Mouse(right ? 0x10u : 0x4u, 0));
  }
  static void Type(string text) {
    foreach (char c in text) {
      if (c == '\n') { Native.Send(Native.Key(0x0D, 0, 0), Native.Key(0x0D, 0, KEYUP)); continue; }
      if (c == '\r') continue;
      Native.Send(Native.Key(0, c, UNICODE), Native.Key(0, c, UNICODE | KEYUP));
    }
  }
  static bool Combo(string combo) {
    var mods = new List<ushort>(); ushort vk = 0;
    foreach (var part in combo.ToLowerInvariant().Split('+')) {
      if (part == "ctrl" || part == "cmd") mods.Add(0x11); // cmd is how a Mac habit says ctrl
      else if (part == "alt" || part == "opt") mods.Add(0x12);
      else if (part == "shift") mods.Add(0x10);
      else if (part == "win") mods.Add(0x5B);
      else if (Keys.ContainsKey(part)) vk = Keys[part];
      else if (part.Length == 1 && char.IsLetterOrDigit(part[0])) vk = char.ToUpperInvariant(part[0]);
      else if (part.Length > 1 && part[0] == 'f') { int n; if (int.TryParse(part.Substring(1), out n) && n >= 1 && n <= 12) vk = (ushort)(0x6F + n); }
    }
    if (vk == 0) return false;
    var seq = new List<Native.INPUT>();
    foreach (var m in mods) seq.Add(Native.Key(m, 0, 0));
    seq.Add(Native.Key(vk, 0, Extended.Contains(vk) ? EXTENDED : 0)); seq.Add(Native.Key(vk, 0, KEYUP | (Extended.Contains(vk) ? EXTENDED : 0)));
    for (int i = mods.Count - 1; i >= 0; i--) seq.Add(Native.Key(mods[i], 0, KEYUP));
    Native.Send(seq.ToArray());
    return true;
  }
  static bool Press(AutomationElement e) {
    object p;
    if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { ((InvokePattern)p).Invoke(); return true; }
    if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { ((TogglePattern)p).Toggle(); return true; }
    if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { ((SelectionItemPattern)p).Select(); return true; }
    return false;
  }
  static bool FocusedIsSecure() { try { var f = AutomationElement.FocusedElement; return f != null && f.Current.IsPassword; } catch { return false; } }

  internal static void Run(Dictionary<string, object> m) {
    var front = Look.Front(); var deny = Program.Strings(m, "deny");
    foreach (var v in new[] { front.Name, front.Id, front.Title }) if (deny.Contains(v.Trim().ToLowerInvariant())) throw new Fail(front.Name + " is in front now, and Kestrel never touches it, so nothing was done.");
    if (Program.Has(m, "pid") && (int)Program.Num(m, "pid", 0) != front.Pid) throw new Fail("A different window came to the front (" + front.Name + "), so nothing was done.");
    string action = Program.Str(m, "action"), text = Program.Str(m, "text"), refId = Program.Str(m, "ref");
    AutomationElement el = refId.Length > 0 && Look.Refs.ContainsKey(refId) ? Look.Refs[refId] : null;
    bool at = Program.Has(m, "x") && Program.Has(m, "y");
    int x = (int)Math.Round(Program.Num(m, "x", 0)), y = (int)Math.Round(Program.Num(m, "y", 0));
    switch (action) {
      case "click": case "double_click": case "right_click":
        if (action == "click" && el != null) { try { if (Press(el)) return; } catch (ElementNotAvailableException) { } }
        if (!at) throw new Fail("There's no place to click.");
        Click(x, y, action == "right_click", action == "double_click" ? 2 : 1); return;
      case "type": case "fill":
        if (text.Length == 0) throw new Fail("There's no text to type.");
        if (el != null && el.Current.IsPassword) throw new Fail("That's a password box: typing passwords is yours to do.");
        object vp;
        if (action == "fill" && el != null && el.TryGetCurrentPattern(ValuePattern.Pattern, out vp) && !((ValuePattern)vp).Current.IsReadOnly) { ((ValuePattern)vp).SetValue(text); return; }
        if (at) { Click(x, y, false, 1); Thread.Sleep(150); }
        if (FocusedIsSecure()) throw new Fail("A password box has the focus: typing passwords is yours to do.");
        if (action == "fill") { Combo("ctrl+a"); Thread.Sleep(80); }
        Type(text); return;
      case "key":
        if (!Combo(Program.Str(m, "keys"))) throw new Fail("Those keys aren't ones Kestrel knows.");
        return;
      case "scroll":
        if (at) { Native.SetCursorPos(x, y); Thread.Sleep(60); }
        int dy = (int)Program.Num(m, "dy", 0), dx = (int)Program.Num(m, "dx", 0);
        if (dy != 0) Native.Send(Native.Mouse(0x0800, -dy * 120 / 100));
        if (dx != 0) Native.Send(Native.Mouse(0x01000, dx * 120 / 100));
        return;
      default: throw new Fail("Unknown step.");
    }
  }
}
