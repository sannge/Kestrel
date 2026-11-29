// The companion: Kestrel's mark beside the pointer, with what Kestrel is doing. It sits in a small window of its own
// with soft edges (per-pixel alpha), and a low-level mouse hook moves it on every pointer move, so it moves with the
// pointer instead of chasing it. When Kestrel points at something, it glides there instead. Windows keeps it out
// of screen captures. Positions are screen pixels.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

class Companion : Form {
  const int W = 720, H = 64, C = 22; // C: the mark's middle, from the window's top-left
  static readonly Color Accent = Color.FromArgb(0x25, 0x7d, 0xe0), Teal = Color.FromArgb(0x2e, 0xd4, 0xbf);
  readonly Timer spin = new Timer { Interval = 16 };
  readonly Bitmap frame = new Bitmap(W, H, PixelFormat.Format32bppArgb);
  readonly Native.HookProc onMouse; // held here so the hook's delegate is never collected
  IntPtr hook; string label = ""; double phase; PointF? gliding;

  public Companion() {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; Size = new Size(W, H);
    spin.Tick += delegate { if (!gliding.HasValue) Follow(); phase += 1.0 / 90; Render(); }; // Follow here too catches a pointer moved without a hook event
    onMouse = (code, msg, info) => {
      if (code >= 0 && !gliding.HasValue) { var p = (Native.POINT)Marshal.PtrToStructure(info, typeof(Native.POINT)); Place(p.X + 16, p.Y + 16); }
      return Native.CallNextHookEx(IntPtr.Zero, code, msg, info);
    };
  }
  protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8 | 0x08000000; return cp; } } // layered, click-through, no taskbar, on top, never takes focus
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Native.SetWindowDisplayAffinity(Handle, 0x11); }

  /** Follows the pointer (glide null) or glides toward a point Kestrel is showing; a null text hides it. */
  internal void Track(string text, PointF? glide) {
    if (text == null) { if (hook != IntPtr.Zero) Native.UnhookWindowsHookEx(hook); hook = IntPtr.Zero; gliding = null; spin.Stop(); Hide(); return; }
    if (hook == IntPtr.Zero) hook = Native.SetWindowsHookEx(14, onMouse, Native.GetModuleHandle(null), 0); // WH_MOUSE_LL
    label = text.Length > 80 ? text.Substring(0, 80) : text;
    if (glide.HasValue) {
      var at = gliding ?? new PointF(Left + C, Top + C);
      gliding = new PointF(at.X + (glide.Value.X - at.X) * 0.25f, at.Y + (glide.Value.Y - at.Y) * 0.25f); Place(gliding.Value.X, gliding.Value.Y);
    } else { gliding = null; Follow(); }
    if (!Visible) Show();
    if (!spin.Enabled) { Render(); spin.Start(); }
  }
  void Follow() { var m = Cursor.Position; Place(m.X + 16, m.Y + 16); }
  void Place(float x, float y) { Native.SetWindowPos(Handle, IntPtr.Zero, (int)x - C, (int)y - C, 0, 0, 0x1 | 0x4 | 0x10); } // keep size and order, don't activate

  // The halo: a glowing blue ring with a white core, and a bright arc that sweeps round it while Kestrel works.
  void DrawMark(Graphics g) {
    g.Clear(Color.Transparent); g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
    var ring = new RectangleF(C - 11, C - 11, 22, 22);
    for (int i = 6; i >= 1; i--) using (var glow = new Pen(Color.FromArgb(16, Accent), 3 + i * 3)) g.DrawEllipse(glow, ring);
    using (var pen = new Pen(Accent, 3)) g.DrawEllipse(pen, ring);
    for (int i = 1; i <= 12; i++) { // the sweep, brightest at its head
      float t = i / 12f; var tint = Color.FromArgb((int)(255 * t), Mix(Accent.R, Teal.R, t), Mix(Accent.G, Teal.G, t), Mix(Accent.B, Teal.B, t));
      using (var pen = new Pen(tint, 3) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawArc(pen, ring, (float)(phase * 360 + t * 120 - 11), 11);
    }
    g.FillEllipse(Brushes.White, C - 2.5f, C - 2.5f, 5, 5);
    if (label.Length == 0) return;
    using (var font = new Font("Segoe UI Semibold", 10f)) {
      var size = g.MeasureString(label, font); var r = new RectangleF(C + 20, C - size.Height / 2 - 4, size.Width + 30, size.Height + 8);
      using (var pill = new GraphicsPath()) using (var bg = new SolidBrush(Color.FromArgb(235, 18, 22, 30))) using (var dot = new SolidBrush(Teal)) {
        pill.AddArc(r.X, r.Y, r.Height, r.Height, 90, 180); pill.AddArc(r.Right - r.Height, r.Y, r.Height, r.Height, 270, 180); pill.CloseFigure();
        g.FillPath(bg, pill); g.FillEllipse(dot, r.X + 10, r.Y + r.Height / 2 - 3, 6, 6);
      }
      g.DrawString(label, font, Brushes.White, r.X + 21, r.Y + 4);
    }
  }
  static int Mix(int a, int b, float t) { return (int)(a + (b - a) * t); }

  void Render() {
    using (var g = Graphics.FromImage(frame)) DrawMark(g);
    IntPtr screen = Native.GetDC(IntPtr.Zero), mem = Native.CreateCompatibleDC(screen), bits = frame.GetHbitmap(Color.FromArgb(0)), old = Native.SelectObject(mem, bits);
    var size = new Native.SIZE { cx = W, cy = H }; var src = new Native.POINT(); var blend = new Native.BLEND { alpha = 255, format = 1 }; // AC_SRC_ALPHA
    Native.UpdateLayeredWindow(Handle, screen, IntPtr.Zero, ref size, mem, ref src, 0, ref blend, 2); // ULW_ALPHA
    Native.SelectObject(mem, old); Native.DeleteObject(bits); Native.DeleteDC(mem); Native.ReleaseDC(IntPtr.Zero, screen);
  }
  protected override void OnFormClosed(FormClosedEventArgs e) { Track(null, null); base.OnFormClosed(e); }
}
