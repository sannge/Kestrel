// Kestrel's screen helper for Windows. Kestrel starts it and sends one JSON request a line on stdin; each answer is
// one JSON line on stdout ({"id", "ok", "result" | "error"}), and {"event": "talk"} when the talk key is pressed.
// It decides nothing: Kestrel has already asked the user for every step it sends. Closing stdin ends it.
// Written for the C# 5 compiler that ships with Windows, so building it needs nothing installed.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

class Fail : Exception { public Fail(string m) : base(m) { } }

static class Program {
  static readonly object OutLock = new object();
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };
  static TextWriter Out;

  internal static void Send(object o) { string s = Json.Serialize(o); lock (OutLock) { Out.Write(s); Out.Write('\n'); Out.Flush(); } }
  internal static string Str(IDictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : ""; }
  internal static bool Has(IDictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null && !(v is string); }
  internal static double Num(IDictionary<string, object> m, string k, double def) { return Has(m, k) ? Convert.ToDouble(m[k], CultureInfo.InvariantCulture) : def; }
  internal static List<string> Strings(IDictionary<string, object> m, string k) {
    var r = new List<string>(); object v;
    if (m.TryGetValue(k, out v) && v is IEnumerable && !(v is string)) foreach (object x in (IEnumerable)v) r.Add(Convert.ToString(x, CultureInfo.InvariantCulture).ToLowerInvariant());
    return r;
  }
  static Dictionary<string, object> Access() {
    return new Dictionary<string, object> { { "screen", true }, { "control", true }, { "platform", "windows" }, { "talkKey", "ctrl+alt+space" } };
  }

  static object Run(Dictionary<string, object> m) {
    var o = Overlay.Instance;
    switch (Str(m, "cmd")) {
      case "hello": case "request": return Access();
      case "front": return Look.Front().ToJson();
      case "look": return Look.Take(Num(m, "maxEdge", 1568), !m.ContainsKey("controls") || Convert.ToBoolean(m["controls"]));
      case "act": Act.Run(m); return new Dictionary<string, object>();
      case "point": o.Ui(delegate { o.Point(Num(m, "x", 0), Num(m, "y", 0), Str(m, "label"), Num(m, "seconds", 5)); }); break;
      case "draw":
        var shapes = new List<Dictionary<string, object>>(); object list;
        if (m.TryGetValue("shapes", out list) && list is IEnumerable) foreach (object s in (IEnumerable)list) { var d = s as Dictionary<string, object>; if (d != null && shapes.Count < 12) shapes.Add(d); }
        o.Ui(delegate { o.Draw(shapes, Num(m, "seconds", 10)); }); break;
      case "listen": Speech.Listen(m.ContainsKey("on") && Convert.ToBoolean(m["on"]), m.ContainsKey("wake") && Convert.ToBoolean(m["wake"])); break;
      case "say": object id; m.TryGetValue("id", out id); Speech.Say(id, Str(m, "text")); return null; // answered when the reading ends
      case "box": string t = Str(m, "text"); o.Ui(delegate { Box.Answer(t); }); break;
      case "buddy": o.Ui(delegate { o.Buddy(m.ContainsKey("on") && Convert.ToBoolean(m["on"]), Str(m, "text")); }); break;
      default: throw new Fail("Unknown request.");
    }
    return new Dictionary<string, object>();
  }

  static void Handle(string line) {
    Dictionary<string, object> m;
    try { m = Json.Deserialize<Dictionary<string, object>>(line); } catch { return; }
    if (m == null) return;
    object id; m.TryGetValue("id", out id);
    try { object r = Run(m); if (r != null) Send(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", r } }); }
    catch (Exception e) { Send(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e is Fail ? e.Message : e.GetType().Name + ": " + e.Message } }); }
  }

  [STAThread]
  static void Main() {
    try { if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) Native.SetProcessDPIAware(); } catch (EntryPointNotFoundException) { Native.SetProcessDPIAware(); }
    Out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var overlay = Overlay.Instance = new Overlay();
    var reader = new Thread(delegate () {
      string line;
      while ((line = input.ReadLine()) != null) Handle(line);
      overlay.Ui(delegate { Application.Exit(); }); // Kestrel has gone
    });
    reader.IsBackground = true; reader.SetApartmentState(ApartmentState.MTA);
    overlay.Shown += delegate { reader.Start(); };
    Application.Run(overlay);
  }
}
