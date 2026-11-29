// The Windows calls the helper needs, in one place.
using System;
using System.Runtime.InteropServices;
using System.Text;

static class Native {
  [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] internal static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] internal static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] internal static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint affinity);
  [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] internal static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
  [DllImport("user32.dll", SetLastError = true)] internal static extern uint SendInput(uint count, INPUT[] inputs, int size);
  // The companion's own window: moved by a low-level mouse hook and drawn with per-pixel alpha.
  internal delegate IntPtr HookProc(int code, IntPtr msg, IntPtr info);
  [DllImport("user32.dll")] internal static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] internal static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] internal static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr msg, IntPtr info);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] internal static extern IntPtr GetModuleHandle(string name);
  [DllImport("user32.dll")] internal static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] internal static extern bool UpdateLayeredWindow(IntPtr hWnd, IntPtr dst, IntPtr at, ref SIZE size, IntPtr src, ref POINT from, uint key, ref BLEND blend, uint flags);
  [DllImport("user32.dll")] internal static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] internal static extern int ReleaseDC(IntPtr hWnd, IntPtr dc);
  [DllImport("gdi32.dll")] internal static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] internal static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] internal static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
  [DllImport("gdi32.dll")] internal static extern bool DeleteObject(IntPtr obj);
  [StructLayout(LayoutKind.Sequential)] internal struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] internal struct SIZE { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] internal struct BLEND { public byte op, flags, alpha, format; }

  internal const uint MOUSE = 0, KEYBOARD = 1;
  [StructLayout(LayoutKind.Sequential)] internal struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] internal struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] internal struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] internal struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }

  internal static void Send(params INPUT[] inputs) { SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
  internal static INPUT Mouse(uint flags, int data) { var i = new INPUT { type = MOUSE }; i.u.mi.dwFlags = flags; i.u.mi.mouseData = unchecked((uint)data); return i; }
  internal static INPUT Key(ushort vk, ushort scan, uint flags) { var i = new INPUT { type = KEYBOARD }; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }
}
