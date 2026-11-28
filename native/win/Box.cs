// The ask box, Ctrl+Alt+K: a small box over whatever is on screen, kept out of screen pictures, so "what's this?"
// is about the app beneath it. Enter sends {"event": "ask"} and hands the keyboard back to the app that was in
// front, so Kestrel's steps go to that app; the answer streams in through {"cmd": "box"}. Escape, or the key
// again, closes it.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

class Box : Form {
  static Box instance;
  readonly TextBox field = new TextBox { BorderStyle = BorderStyle.None, Font = new Font("Segoe UI", 14f), Width = 528, Left = 16, Top = 14, BackColor = Color.FromArgb(32, 32, 36), ForeColor = Color.White };
  readonly Label answer = new Label { Font = new Font("Segoe UI", 10f), ForeColor = Color.Gainsboro, Left = 16, Top = 54, MaximumSize = new Size(528, 0), AutoSize = true };
  IntPtr before = IntPtr.Zero;

  Box() {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
    BackColor = Color.FromArgb(32, 32, 36); Width = 560; Height = 56; KeyPreview = true;
    Controls.Add(field); Controls.Add(answer);
    field.KeyDown += delegate (object s, KeyEventArgs e) {
      if (e.KeyCode != Keys.Enter) return;
      e.SuppressKeyPress = true; string text = field.Text.Trim(); if (text.Length == 0) return;
      Program.Send(new Dictionary<string, object> { { "event", "ask" }, { "text", text } }); Show("Thinking…"); field.SelectAll();
      if (before != IntPtr.Zero) Native.SetForegroundWindow(before);
    };
    KeyDown += delegate (object s, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Hide(); };
  }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Native.SetWindowDisplayAffinity(Handle, 0x11); } // never in screen pictures

  static Box Get() { if (instance == null || instance.IsDisposed) instance = new Box(); return instance; }
  internal static void Toggle() { var b = Get(); if (b.Visible) b.Hide(); else b.Open(); }
  void Open() {
    before = Native.GetForegroundWindow(); field.Text = ""; Show("");
    var area = Screen.FromPoint(Cursor.Position).WorkingArea; Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + 120);
    base.Show(); Activate(); field.Focus();
  }
  /** The answer so far, growing down from the box's top, never taller than 460 pixels. */
  internal void Show(string text) {
    answer.Text = text.Length > 4000 ? text.Substring(0, 4000) : text; answer.Visible = text.Length > 0;
    Height = Math.Min(460, text.Length > 0 ? answer.Bottom + 14 : 56);
  }
  internal static void Answer(string text) { var b = Get(); b.Show(text); if (!b.Visible && text.Length > 0) { b.before = IntPtr.Zero; b.Show(); } }
  protected override bool ShowWithoutActivation { get { return true; } } // an answer never takes the keyboard; the key does
}
