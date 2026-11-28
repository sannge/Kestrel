// What's on the screen: a picture of the monitor under the pointer (never Kestrel's own drawings, which Windows
// keeps out of captures), the front app, and the front window's controls from UI Automation. Password boxes are
// listed but their text never read.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Text;
using System.Windows.Automation;
using System.Windows.Forms;

class Front {
  public string Name = "", Id = "", Title = ""; public int Pid; public IntPtr Hwnd;
  public Dictionary<string, object> ToJson() { return new Dictionary<string, object> { { "name", Name }, { "id", Id }, { "pid", Pid }, { "title", Title } }; }
}

static class Look {
  /** The last look's controls, so a step can use the very element the user approved. */
  internal static Dictionary<string, AutomationElement> Refs = new Dictionary<string, AutomationElement>();
  static readonly Dictionary<ControlType, string> Roles = new Dictionary<ControlType, string> {
    { ControlType.Button, "button" }, { ControlType.SplitButton, "button" }, { ControlType.Edit, "text box" }, { ControlType.CheckBox, "checkbox" },
    { ControlType.RadioButton, "option" }, { ControlType.ComboBox, "combo box" }, { ControlType.Hyperlink, "link" }, { ControlType.MenuItem, "menu item" },
    { ControlType.TabItem, "tab" }, { ControlType.ListItem, "item" }, { ControlType.TreeItem, "item" }, { ControlType.DataItem, "cell" }, { ControlType.Slider, "slider" },
  };

  internal static Front Front() {
    var f = new Front { Hwnd = Native.GetForegroundWindow() };
    uint pid; Native.GetWindowThreadProcessId(f.Hwnd, out pid); f.Pid = (int)pid;
    var sb = new StringBuilder(512); Native.GetWindowText(f.Hwnd, sb, sb.Capacity); f.Title = sb.ToString();
    try {
      var p = Process.GetProcessById(f.Pid); f.Id = f.Name = p.ProcessName;
      try { var d = p.MainModule.FileVersionInfo.FileDescription; if (!string.IsNullOrEmpty(d)) f.Name = d; } catch { } // an elevated app hides this
    } catch { }
    return f;
  }

  internal static Dictionary<string, object> Take(double maxEdge, bool controls) {
    var f = Front();
    Rectangle b = Screen.FromPoint(Cursor.Position).Bounds;
    double shrink = Math.Max(1, Math.Max(b.Width, b.Height) / maxEdge);
    int w = (int)(b.Width / shrink), h = (int)(b.Height / shrink);
    string data;
    using (var full = new Bitmap(b.Width, b.Height, PixelFormat.Format24bppRgb))
    using (var small = new Bitmap(w, h, PixelFormat.Format24bppRgb))
    using (var ms = new MemoryStream()) {
      using (var g = Graphics.FromImage(full)) g.CopyFromScreen(b.Location, Point.Empty, b.Size);
      using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(full, 0, 0, w, h); }
      var jpeg = Array.Find(ImageCodecInfo.GetImageEncoders(), c => c.MimeType == "image/jpeg");
      var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
      small.Save(ms, jpeg, ps); data = Convert.ToBase64String(ms.ToArray());
    }
    var r = new Dictionary<string, object> {
      { "image", data }, { "mime", "image/jpeg" }, { "width", w }, { "height", h }, { "origin", new double[] { b.X, b.Y } }, { "scale", (double)b.Width / w }, { "app", f.ToJson() },
    };
    if (controls) r["controls"] = Controls(f.Hwnd, b);
    return r;
  }

  static List<object> Controls(IntPtr hwnd, Rectangle screen) {
    Refs = new Dictionary<string, AutomationElement>();
    var list = new List<object>();
    var cache = new CacheRequest();
    foreach (var p in new AutomationProperty[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsPasswordProperty, AutomationElement.IsOffscreenProperty }) cache.Add(p);
    AutomationElement root;
    try { root = AutomationElement.FromHandle(hwnd).GetUpdatedCache(cache); } catch { return list; }
    var walker = TreeWalker.ControlViewWalker;
    var stack = new Stack<KeyValuePair<AutomationElement, int>>();
    stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
    int seen = 0;
    while (stack.Count > 0 && list.Count < 150 && seen < 3000) {
      var item = stack.Pop(); var e = item.Key; seen++;
      try {
        if (e.Cached.IsOffscreen && item.Value > 0) continue;
        string role; var r = e.Cached.BoundingRectangle;
        if (Roles.TryGetValue(e.Cached.ControlType, out role) && !r.IsEmpty && r.Width > 1 && r.Height > 1 && screen.IntersectsWith(new Rectangle((int)r.X, (int)r.Y, (int)r.Width, (int)r.Height))) {
          string label = e.Cached.Name ?? "";
          if (label.Length > 0 || role == "text box") {
            string id = "w" + list.Count; Refs[id] = e;
            list.Add(new Dictionary<string, object> { { "ref", id }, { "role", role }, { "label", label.Length > 120 ? label.Substring(0, 120) : label }, { "frame", new double[] { r.X, r.Y, r.Width, r.Height } }, { "secure", e.Cached.IsPassword } });
          }
        }
        if (item.Value >= 30) continue;
        var kids = new List<AutomationElement>();
        for (var k = walker.GetFirstChild(e, cache); k != null && kids.Count < 400; k = walker.GetNextSibling(k, cache)) kids.Add(k);
        for (int i = kids.Count - 1; i >= 0; i--) stack.Push(new KeyValuePair<AutomationElement, int>(kids[i], item.Value + 1));
      } catch (ElementNotAvailableException) { } // it closed while being read
    }
    return list;
  }
}
