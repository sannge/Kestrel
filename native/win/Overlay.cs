// Kestrel on top of the screen: one see-through, click-through window over every monitor that Windows keeps out of
// screen captures. It holds the buddy (a dot that follows the pointer, with what Kestrel is doing), the pointer
// Kestrel moves to show where something is, and the boxes, circles, arrows and labels it draws. It also owns the
// keys: Ctrl+Alt with Space to talk, K for the ask box, S to show the window and Escape to stop. Positions are screen pixels, the same as the pictures' coordinates.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using Microsoft.Win32;

class Overlay : Form {
  internal static Overlay Instance;
  static readonly Color Accent = Color.FromArgb(0x25, 0x7d, 0xe0), Key = Color.FromArgb(255, 0, 255);
  List<Dictionary<string, object>> shapes = new List<Dictionary<string, object>>();
  DateTime clearAt = DateTime.MinValue, pointUntil = DateTime.MinValue;
  bool buddyOn; string buddyText = "", pointLabel = ""; PointF target; PointF? dot;
  readonly Timer timer = new Timer { Interval = 33 };
  NotifyIcon tray;

  public Overlay() {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
    BackColor = Key; TransparencyKey = Key; DoubleBuffered = true; Bounds = SystemInformation.VirtualScreen;
    timer.Tick += delegate { Tick(); };
    SystemEvents.DisplaySettingsChanged += delegate { Ui(delegate { Bounds = SystemInformation.VirtualScreen; }); };
  }
  protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000; return cp; } } // layered, click-through, no taskbar, never takes focus
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    Native.SetWindowDisplayAffinity(Handle, 0x11); // never in screen pictures
    foreach (int[] k in new[] { new[] { 1, 0x20 }, new[] { 2, 0x4B }, new[] { 3, 0x53 }, new[] { 4, 0x1B } }) Native.RegisterHotKey(Handle, k[0], 0x1 | 0x2 | 0x4000, (uint)k[1]); // Ctrl+Alt with Space (talk), K (ask), S (show), Esc (stop); no repeats
    // Kestrel by the clock, so it keeps running (reminders, the talk key) after its window is closed.
    string ico = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\..\assets\kestrel.ico"), dash = "-";
    tray = new NotifyIcon { Text = "Kestrel", Icon = System.IO.File.Exists(ico) ? new Icon(ico) : SystemIcons.Application, ContextMenuStrip = new ContextMenuStrip() };
    foreach (string[] p in new[] { new[] { "Open Kestrel (Ctrl+Alt+S)", "open" }, new[] { "Talk (Ctrl+Alt+Space)", "talk" }, new[] { "Ask (Ctrl+Alt+K)", "ask-box" }, new[] { "Stop (Ctrl+Alt+Esc)", "stop" }, new[] { dash, "" }, new[] { "Quit Kestrel", "quit" } }) {
      string ev = p[1];
      if (p[0] == dash) tray.ContextMenuStrip.Items.Add(new ToolStripSeparator()); else tray.ContextMenuStrip.Items.Add(p[0], null, delegate { if (ev == "ask-box") Box.Toggle(); else Event(ev); });
    }
    tray.DoubleClick += delegate { Event("open"); }; tray.Visible = true;
  }
  static void Event(string e) { Program.Send(new Dictionary<string, object> { { "event", e } }); }
  protected override void OnFormClosed(FormClosedEventArgs e) { if (tray != null) tray.Dispose(); base.OnFormClosed(e); } // no ghost icon left behind
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0312) { int id = m.WParam.ToInt32(); if (id == 2) Box.Toggle(); else Event(id == 3 ? "open" : id == 4 ? "stop" : "talk"); }
    base.WndProc(ref m);
  }
  internal void Ui(Action a) { if (IsHandleCreated && !IsDisposed) BeginInvoke(a); }

  internal void Point(double x, double y, string label, double seconds) { target = new PointF((float)x, (float)y); pointLabel = label; pointUntil = DateTime.Now.AddSeconds(seconds); timer.Start(); }
  internal void Draw(List<Dictionary<string, object>> s, double seconds) { shapes = s; clearAt = DateTime.Now.AddSeconds(seconds); timer.Start(); Invalidate(); }
  internal void Buddy(bool on, string text) { buddyOn = on; buddyText = text; timer.Start(); }

  void Tick() {
    var now = DateTime.Now; bool pointing = now < pointUntil;
    if (now > clearAt) shapes = new List<Dictionary<string, object>>();
    var mouse = Cursor.Position; var goal = pointing ? target : new PointF(mouse.X + 16, mouse.Y + 16);
    if (buddyOn || pointing) dot = dot.HasValue ? new PointF(dot.Value.X + (goal.X - dot.Value.X) * 0.22f, dot.Value.Y + (goal.Y - dot.Value.Y) * 0.22f) : goal;
    else dot = null;
    Invalidate();
    if (!dot.HasValue && shapes.Count == 0) timer.Stop(); // nothing left to show
  }

  PointF Local(double x, double y) { return new PointF((float)x - Bounds.X, (float)y - Bounds.Y); }
  static double N(Dictionary<string, object> s, string k) { return Program.Num(s, k, 0); }
  void Pill(Graphics g, string text, PointF p) {
    if (text.Length > 80) text = text.Substring(0, 80);
    using (var font = new Font("Segoe UI Semibold", 10f)) {
      var size = g.MeasureString(text, font);
      var r = new RectangleF(p.X, p.Y, size.Width + 16, size.Height + 6);
      using (var bg = new SolidBrush(Color.FromArgb(24, 24, 28))) g.FillRectangle(bg, r);
      g.DrawString(text, font, Brushes.White, r.X + 8, r.Y + 3);
    }
  }
  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics; g.SmoothingMode = SmoothingMode.None; // smoothing would fringe against the see-through colour
    using (var pen = new Pen(Accent, 4)) {
      pen.StartCap = pen.EndCap = LineCap.Round;
      foreach (var s in shapes) {
        var p = Local(N(s, "x"), N(s, "y")); float w = (float)N(s, "w"), h = (float)N(s, "h"); string text = Program.Str(s, "text");
        switch (Program.Str(s, "kind")) {
          case "box": g.DrawRectangle(pen, p.X, p.Y, w, h); break;
          case "circle": if (w > 0 || h > 0) g.DrawEllipse(pen, p.X - 4, p.Y - 4, w + 8, h + 8); else g.DrawEllipse(pen, p.X - 30, p.Y - 30, 60, 60); break;
          case "underline": g.DrawLine(pen, p.X, p.Y, p.X + w, p.Y); break;
          case "arrow":
            var q = new PointF(p.X + w, p.Y + h); double a = Math.Atan2(q.Y - p.Y, q.X - p.X);
            g.DrawLine(pen, p, q);
            foreach (var d in new[] { 2.6, -2.6 }) g.DrawLine(pen, q, new PointF(q.X + (float)(16 * Math.Cos(a + d)), q.Y + (float)(16 * Math.Sin(a + d))));
            break;
        }
        if (text.Length > 0) Pill(g, text, new PointF(p.X, Math.Max(0, p.Y - 30)));
      }
    }
    if (!dot.HasValue) return;
    var c = Local(dot.Value.X, dot.Value.Y);
    g.FillEllipse(Brushes.White, c.X - 9, c.Y - 9, 18, 18);
    using (var b = new SolidBrush(Accent)) g.FillEllipse(b, c.X - 7, c.Y - 7, 14, 14);
    string label = DateTime.Now < pointUntil ? pointLabel : buddyText;
    if (label.Length > 0) Pill(g, label, new PointF(c.X + 14, c.Y + 6));
  }
}
