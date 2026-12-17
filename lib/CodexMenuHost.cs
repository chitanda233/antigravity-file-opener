using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace FileOpenerNativeMenu
{
    internal static class Win32
    {
        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;

        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_APPWINDOW = 0x00040000;

        public const int WM_QUIT = 0x0012;
        public const int WM_USER_INSTALL_HOOKS = 0x0401;
        public const int WM_USER_UNINSTALL_HOOKS = 0x0402;

        public const int WM_KEYDOWN = 0x0100;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int WM_MOUSEMOVE = 0x0200;
        public const int WM_LBUTTONDOWN = 0x0201;
        public const int WM_RBUTTONDOWN = 0x0204;
        public const int WM_RBUTTONUP = 0x0205;
        public const int WM_MBUTTONDOWN = 0x0207;
        public const int WM_XBUTTONDOWN = 0x020B;
        public const int WM_NCLBUTTONDOWN = 0x00A1;
        public const int WM_NCRBUTTONDOWN = 0x00A4;
        public const int WM_NCRBUTTONUP = 0x00A5;
        public const int WM_NCMBUTTONDOWN = 0x00A7;
        public const int WM_NCXBUTTONDOWN = 0x00AB;
        public const int WM_MOUSEWHEEL = 0x020A;
        public const int WM_MOUSEHWHEEL = 0x020E;

        public const uint INPUT_MOUSE = 0;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        public static readonly IntPtr MAGIC_REPLAY_TAG = new IntPtr(0x464F5250); // 'FORP'

        public const int VK_RETURN = 0x0D;
        public const int VK_ESCAPE = 0x1B;
        public const int VK_LEFT = 0x25;
        public const int VK_UP = 0x26;
        public const int VK_RIGHT = 0x27;
        public const int VK_DOWN = 0x28;

        public delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public POINT pt;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public MOUSEINPUT mi;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        public static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr ExtractIcon(IntPtr hInst, string lpszExeFileName, int nIconIndex);

        [DllImport("user32.dll")]
        public static extern bool DestroyIcon(IntPtr hIcon);

        public static void EnableHighDpi()
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch { try { SetProcessDPIAware(); } catch { } }
        }

        public static void ApplyWin11MenuChrome(IntPtr hwnd, bool isDark)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                int cornerPref = 2; // DWMWCP_ROUND
                DwmSetWindowAttribute(hwnd, 33, ref cornerPref, 4);
                int darkVal = isDark ? 1 : 0;
                DwmSetWindowAttribute(hwnd, 20, ref darkVal, 4);
            }
            catch { }
        }
    }

    internal sealed class CodexColorTable : ProfessionalColorTable
    {
        private readonly bool _dark;
        public CodexColorTable(bool dark) { _dark = dark; UseSystemColors = false; }

        public Color BgColor { get { return _dark ? Color.FromArgb(24, 25, 29) : Color.FromArgb(255, 255, 255); } }
        public Color BorderCol { get { return _dark ? Color.FromArgb(52, 55, 64) : Color.FromArgb(218, 222, 230); } }
        public Color HoverCol { get { return _dark ? Color.FromArgb(43, 46, 55) : Color.FromArgb(236, 242, 254); } }
        public Color SepCol { get { return _dark ? Color.FromArgb(46, 49, 58) : Color.FromArgb(230, 233, 239); } }
        public Color TextCol { get { return _dark ? Color.FromArgb(236, 239, 244) : Color.FromArgb(24, 26, 31); } }
        public Color MutedCol { get { return _dark ? Color.FromArgb(118, 126, 140) : Color.FromArgb(148, 155, 168); } }

        public override Color ToolStripDropDownBackground { get { return BgColor; } }
        public override Color ImageMarginGradientBegin { get { return BgColor; } }
        public override Color ImageMarginGradientMiddle { get { return BgColor; } }
        public override Color ImageMarginGradientEnd { get { return BgColor; } }
        public override Color MenuBorder { get { return BorderCol; } }
        public override Color MenuItemBorder { get { return Color.Transparent; } }
        public override Color MenuItemSelected { get { return HoverCol; } }
        public override Color MenuItemSelectedGradientBegin { get { return HoverCol; } }
        public override Color MenuItemSelectedGradientEnd { get { return HoverCol; } }
        public override Color MenuItemPressedGradientBegin { get { return HoverCol; } }
        public override Color MenuItemPressedGradientEnd { get { return HoverCol; } }
        public override Color SeparatorDark { get { return SepCol; } }
        public override Color SeparatorLight { get { return Color.Transparent; } }
    }

    internal sealed class CodexMenuRenderer : ToolStripProfessionalRenderer
    {
        private readonly CodexColorTable _palette;
        public CodexMenuRenderer(bool dark) : base(new CodexColorTable(dark))
        {
            _palette = (CodexColorTable)ColorTable;
            RoundedEdges = true;
        }

        private static GraphicsPath RoundRect(Rectangle r, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = radius * 2;
            if (d <= 0 || r.Width <= d || r.Height <= d)
            {
                path.AddRectangle(r);
                return path;
            }
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Selected || !e.Item.Enabled) return;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Rectangle rect = new Rectangle(4, 1, e.Item.Width - 8, e.Item.Height - 2);
            using (GraphicsPath path = RoundRect(rect, 5))
            using (SolidBrush brush = new SolidBrush(_palette.HoverCol))
            {
                e.Graphics.FillPath(brush, path);
            }
        }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = e.Item.Enabled ? _palette.TextCol : _palette.MutedCol;
            base.OnRenderItemText(e);
        }

        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
        {
            e.ArrowColor = e.Item.Enabled ? _palette.TextCol : _palette.MutedCol;
            base.OnRenderArrow(e);
        }

        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            int y = e.Item.Height / 2;
            using (Pen pen = new Pen(_palette.SepCol, 1f))
            {
                e.Graphics.DrawLine(pen, 10, y, e.Item.Width - 10, y);
            }
        }

        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            Rectangle r = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
            using (Pen pen = new Pen(_palette.BorderCol, 1f))
            {
                e.Graphics.DrawRectangle(pen, r);
            }
        }
    }

    internal static class IconBank
    {
        private static readonly Dictionary<string, Image> Cache = new Dictionary<string, Image>(StringComparer.OrdinalIgnoreCase);

        private static Image ScaleIcon(Icon ico, int size)
        {
            Bitmap bmp = new Bitmap(size, size);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.DrawIcon(ico, new Rectangle(0, 0, size, size));
            }
            return bmp;
        }

        public static Image GetExeIcon(string exePath, int size)
        {
            if (string.IsNullOrEmpty(exePath)) return null;
            string key = exePath + "|" + size;
            Image cached;
            if (Cache.TryGetValue(key, out cached)) return cached;

            Image img = null;
            try
            {
                if (File.Exists(exePath))
                {
                    using (Icon ico = Icon.ExtractAssociatedIcon(exePath))
                    {
                        if (ico != null) img = ScaleIcon(ico, size);
                    }
                }
            }
            catch { }

            if (img == null)
            {
                try
                {
                    IntPtr hIco = Win32.ExtractIcon(IntPtr.Zero, exePath, 0);
                    if (hIco != IntPtr.Zero && hIco.ToInt64() > 1)
                    {
                        try
                        {
                            using (Icon ico = Icon.FromHandle(hIco))
                            {
                                img = ScaleIcon(ico, size);
                            }
                        }
                        finally { Win32.DestroyIcon(hIco); }
                    }
                }
                catch { }
            }

            Cache[key] = img;
            return img;
        }

        public static Image DrawGlyph(string kind, bool dark, int size)
        {
            string key = "glyph|" + kind + "|" + dark + "|" + size;
            Image cached;
            if (Cache.TryGetValue(key, out cached)) return cached;

            Bitmap bmp = new Bitmap(size, size);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                Color fg = dark ? Color.FromArgb(215, 222, 234) : Color.FromArgb(65, 72, 86);
                float s = size / 16f;
                if (kind == "folder")
                {
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(245, 158, 11)))
                    {
                        g.FillRectangle(b, 2 * s, 5 * s, 12 * s, 9 * s);
                        g.FillRectangle(b, 2 * s, 3 * s, 6 * s, 3 * s);
                    }
                }
                else if (kind == "terminal")
                {
                    using (SolidBrush b = new SolidBrush(Color.FromArgb(51, 65, 85)))
                        g.FillRectangle(b, 1.5f * s, 2.5f * s, 13 * s, 11 * s);
                    using (Pen p = new Pen(Color.White, 1.5f * s))
                    {
                        g.DrawLines(p, new PointF[] { new PointF(4 * s, 6 * s), new PointF(7 * s, 8 * s), new PointF(4 * s, 10 * s) });
                        g.DrawLine(p, 8 * s, 10 * s, 12 * s, 10 * s);
                    }
                }
                else if (kind == "copy")
                {
                    using (Pen p = new Pen(fg, 1.35f * s))
                    {
                        g.DrawRectangle(p, 5 * s, 5 * s, 8.5f * s, 8.5f * s);
                        g.DrawLines(p, new PointF[] { new PointF(3 * s, 11 * s), new PointF(3 * s, 3 * s), new PointF(11 * s, 3 * s) });
                    }
                }
                else if (kind == "save")
                {
                    using (Pen p = new Pen(fg, 1.35f * s))
                    {
                        g.DrawRectangle(p, 2.5f * s, 2.5f * s, 11 * s, 11 * s);
                        g.DrawRectangle(p, 5 * s, 2.5f * s, 6 * s, 4 * s);
                    }
                }
                else if (kind == "openwith")
                {
                    using (Pen p = new Pen(fg, 1.35f * s))
                    {
                        g.DrawRectangle(p, 2.5f * s, 4.5f * s, 9 * s, 9 * s);
                        g.DrawLine(p, 7 * s, 9 * s, 13.5f * s, 2.5f * s);
                    }
                }
                else if (kind == "sidepane")
                {
                    using (Pen p = new Pen(fg, 1.35f * s))
                    {
                        g.DrawRectangle(p, 2 * s, 2.5f * s, 12 * s, 11 * s);
                        g.DrawLine(p, 9.5f * s, 2.5f * s, 9.5f * s, 13.5f * s);
                    }
                }
                else
                {
                    using (Pen p = new Pen(fg, 1.35f * s))
                        g.DrawRectangle(p, 3 * s, 2 * s, 10 * s, 12 * s);
                }
            }
            Cache[key] = bmp;
            return bmp;
        }
    }

    /**
     * ToolWindow-flagged Form, ContextMenuStrip & DropDownMenu so Windows Explorer NEVER
     * creates a taskbar button or Alt+Tab entry when the popup menu appears!
     */
    internal sealed class HiddenInvokerForm : Form
    {
        public HiddenInvokerForm()
        {
            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
            Size = new Size(0, 0);
            Opacity = 0;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Win32.WS_EX_TOOLWINDOW;
                cp.ExStyle &= ~Win32.WS_EX_APPWINDOW;
                return cp;
            }
        }
    }

    internal sealed class SilentContextMenuStrip : ContextMenuStrip
    {
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Win32.WS_EX_TOOLWINDOW;
                cp.ExStyle &= ~Win32.WS_EX_APPWINDOW;
                return cp;
            }
        }
    }

    internal sealed class SilentDropDownMenu : ToolStripDropDownMenu
    {
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Win32.WS_EX_TOOLWINDOW;
                cp.ExStyle &= ~Win32.WS_EX_APPWINDOW;
                return cp;
            }
        }
    }

    internal sealed class ActiveMenuSession
    {
        public int ReqId;
        public ContextMenuStrip Menu;
        public ToolStripDropDown SubMenu;
        public string ChosenAction = "";
        public volatile bool Completed = false;
        // Cached bounds updated on UI thread so hook thread checks bounds lock-free with zero UI marshaling!
        public Rectangle MainBounds = Rectangle.Empty;
        public Rectangle SubBounds = Rectangle.Empty;
        public volatile bool SubVisible = false;
    }

    internal static class Program
    {
        private static readonly Win32.LowLevelHookProc MouseHookDelegate = OnLowLevelMouse;
        private static readonly Win32.LowLevelHookProc KeyHookDelegate = OnLowLevelKeyboard;

        // Dedicated high-priority pure message-pump thread ID for hooks (NEVER blocked by GDI+ UI rendering!)
        private static uint _hookThreadId = 0;
        private static IntPtr _mouseHook = IntPtr.Zero;
        private static IntPtr _keyHook = IntPtr.Zero;
        private static bool _swallowingOutsideRight = false;
        private static bool _deferredUninstall = false;
        private static Point _rightDownPt = Point.Empty;
        private static int _rightDownTick = 0;

        private static Control _invoker;
        private static Font _sharedFont;
        private static float _dpiScale = 1f;
        private static readonly CodexMenuRenderer DarkRenderer = new CodexMenuRenderer(true);
        private static readonly CodexMenuRenderer LightRenderer = new CodexMenuRenderer(false);

        private static StreamWriter _writer;
        private static readonly object WriterLock = new object();
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        private static volatile ActiveMenuSession _active = null;

        private static string GetStr(Dictionary<string, object> d, string key, string defVal = "")
        {
            object v;
            return d != null && d.TryGetValue(key, out v) && v != null ? Convert.ToString(v) : defVal;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool defVal = false)
        {
            object v;
            if (d == null || !d.TryGetValue(key, out v) || v == null) return defVal;
            if (v is bool) return (bool)v;
            bool b;
            return bool.TryParse(Convert.ToString(v), out b) ? b : defVal;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int defVal = 0)
        {
            object v;
            if (d == null || !d.TryGetValue(key, out v) || v == null) return defVal;
            int n;
            return int.TryParse(Convert.ToString(v), out n) ? n : defVal;
        }

        private static void WriteResult(int reqId, bool ok, string action, string error = null)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>
            {
                { "id", reqId },
                { "ok", ok },
                { "action", action ?? "" }
            };
            if (!string.IsNullOrEmpty(error)) payload["error"] = error;
            string json = Serializer.Serialize(payload);
            string b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(json));
            lock (WriterLock)
            {
                _writer.WriteLine("RESULT:" + b64);
            }
        }

        private static void RequestHooks(bool enable)
        {
            if (_hookThreadId == 0) return;
            Win32.PostThreadMessage(
                _hookThreadId,
                enable ? (uint)Win32.WM_USER_INSTALL_HOOKS : (uint)Win32.WM_USER_UNINSTALL_HOOKS,
                IntPtr.Zero,
                IntPtr.Zero
            );
        }

        /**
         * Dedicated ultra-fast hook thread:
         * Short-circuits `WM_MOUSEMOVE` on the VERY FIRST instruction with zero allocations
         * and zero contention with the WinForms GDI+ UI thread — eliminating all cursor lag!
         */
        private static void HookThreadMain(object readyEvtObj)
        {
            ManualResetEvent readyEvt = (ManualResetEvent)readyEvtObj;
            _hookThreadId = Win32.GetCurrentThreadId();
            // Force message queue creation before signaling ready
            Win32.MSG msg;
            readyEvt.Set();

            IntPtr hMod = Win32.GetModuleHandle(null);
            while (Win32.GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                if (msg.message == Win32.WM_USER_INSTALL_HOOKS)
                {
                    _deferredUninstall = false;
                    if (_mouseHook == IntPtr.Zero)
                        _mouseHook = Win32.SetWindowsHookEx(Win32.WH_MOUSE_LL, MouseHookDelegate, hMod, 0);
                    if (_keyHook == IntPtr.Zero)
                        _keyHook = Win32.SetWindowsHookEx(Win32.WH_KEYBOARD_LL, KeyHookDelegate, hMod, 0);
                }
                else if (msg.message == Win32.WM_USER_UNINSTALL_HOOKS)
                {
                    // If user is currently mid-click holding right button outside, wait for WM_RBUTTONUP to replay cleanly
                    if (_swallowingOutsideRight && unchecked(Environment.TickCount - _rightDownTick) < 800)
                    {
                        _deferredUninstall = true;
                    }
                    else
                    {
                        _swallowingOutsideRight = false;
                        _deferredUninstall = false;
                        if (_mouseHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_mouseHook); _mouseHook = IntPtr.Zero; }
                        if (_keyHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_keyHook); _keyHook = IntPtr.Zero; }
                    }
                }
            }

            if (_mouseHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_mouseHook); _mouseHook = IntPtr.Zero; }
            if (_keyHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_keyHook); _keyHook = IntPtr.Zero; }
        }

        private static void ReplayCleanRightClick()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                // Brief 10ms pause so the hook callback finishes returning and old popup window teardown settles
                Thread.Sleep(10);
                Win32.INPUT[] inputs = new Win32.INPUT[2];
                inputs[0].type = Win32.INPUT_MOUSE;
                inputs[0].mi.dwFlags = Win32.MOUSEEVENTF_RIGHTDOWN;
                inputs[0].mi.dwExtraInfo = Win32.MAGIC_REPLAY_TAG;

                inputs[1].type = Win32.INPUT_MOUSE;
                inputs[1].mi.dwFlags = Win32.MOUSEEVENTF_RIGHTUP;
                inputs[1].mi.dwExtraInfo = Win32.MAGIC_REPLAY_TAG;

                Win32.SendInput(2, inputs, Marshal.SizeOf(typeof(Win32.INPUT)));
            });
        }

        private static IntPtr OnLowLevelMouse(int nCode, IntPtr wParam, IntPtr lParam)
        {
            // FAST PATH: Immediately pass through all mouse movements (1000Hz+ mice) with ZERO work!
            if (nCode < 0 || wParam == (IntPtr)Win32.WM_MOUSEMOVE)
            {
                return Win32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
            }

            int msg = wParam.ToInt32();

            // Complete a swallowed outside right-click cycle on physical button release
            if (_swallowingOutsideRight && (msg == Win32.WM_RBUTTONUP || msg == Win32.WM_NCRBUTTONUP))
            {
                Win32.MSLLHOOKSTRUCT upInfo = (Win32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Win32.MSLLHOOKSTRUCT));
                if (upInfo.dwExtraInfo == Win32.MAGIC_REPLAY_TAG)
                {
                    return Win32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                }

                _swallowingOutsideRight = false;
                int dx = Math.Abs(upInfo.pt.X - _rightDownPt.X);
                int dy = Math.Abs(upInfo.pt.Y - _rightDownPt.Y);

                if ((_deferredUninstall || _active == null) && _active == null)
                {
                    _deferredUninstall = false;
                    if (_mouseHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_mouseHook); _mouseHook = IntPtr.Zero; }
                    if (_keyHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_keyHook); _keyHook = IntPtr.Zero; }
                }

                // Replay a clean right-click at the new cursor target unless user performed a drag gesture
                if (dx <= 24 && dy <= 24)
                {
                    ReplayCleanRightClick();
                }
                return new IntPtr(1);
            }

            ActiveMenuSession cur = _active;
            if (cur != null && !cur.Completed)
            {
                if (msg == Win32.WM_MOUSEWHEEL || msg == Win32.WM_MOUSEHWHEEL)
                {
                    try { _invoker.BeginInvoke((MethodInvoker)delegate { CloseActiveSession(cur); }); }
                    catch { }
                }
                else if (
                    msg == Win32.WM_RBUTTONDOWN ||
                    msg == Win32.WM_NCRBUTTONDOWN)
                {
                    Win32.MSLLHOOKSTRUCT info = (Win32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Win32.MSLLHOOKSTRUCT));
                    if (info.dwExtraInfo == Win32.MAGIC_REPLAY_TAG)
                    {
                        return Win32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }
                    Point pt = new Point(info.pt.X, info.pt.Y);
                    bool inMain = cur.MainBounds.Contains(pt);
                    bool inSub = cur.SubVisible && cur.SubBounds.Contains(pt);
                    if (!inMain && !inSub)
                    {
                        // User right-clicked directly on another file/target while a menu was open:
                        // Swallow this focus-eaten right-down, tear down old menu immediately, and replay cleanly on right-up!
                        _swallowingOutsideRight = true;
                        _rightDownPt = pt;
                        _rightDownTick = Environment.TickCount;
                        try { _invoker.BeginInvoke((MethodInvoker)delegate { CloseActiveSession(cur); }); }
                        catch { }
                        return new IntPtr(1);
                    }
                }
                else if (
                    msg == Win32.WM_LBUTTONDOWN ||
                    msg == Win32.WM_MBUTTONDOWN ||
                    msg == Win32.WM_XBUTTONDOWN ||
                    msg == Win32.WM_NCLBUTTONDOWN ||
                    msg == Win32.WM_NCMBUTTONDOWN ||
                    msg == Win32.WM_NCXBUTTONDOWN)
                {
                    Win32.MSLLHOOKSTRUCT info = (Win32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Win32.MSLLHOOKSTRUCT));
                    Point pt = new Point(info.pt.X, info.pt.Y);
                    bool inMain = cur.MainBounds.Contains(pt);
                    bool inSub = cur.SubVisible && cur.SubBounds.Contains(pt);
                    if (!inMain && !inSub)
                    {
                        try { _invoker.BeginInvoke((MethodInvoker)delegate { CloseActiveSession(cur); }); }
                        catch { }
                    }
                }
            }
            return Win32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        private static IntPtr OnLowLevelKeyboard(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                ActiveMenuSession cur = _active;
                if (cur != null && !cur.Completed)
                {
                    int msg = wParam.ToInt32();
                    if (msg == Win32.WM_KEYDOWN || msg == Win32.WM_SYSKEYDOWN)
                    {
                        int vk = Marshal.ReadInt32(lParam);
                        bool isMenuNav =
                            vk == Win32.VK_UP ||
                            vk == Win32.VK_DOWN ||
                            vk == Win32.VK_LEFT ||
                            vk == Win32.VK_RIGHT ||
                            vk == Win32.VK_RETURN;
                        if (!isMenuNav)
                        {
                            try { _invoker.BeginInvoke((MethodInvoker)delegate { CloseActiveSession(cur); }); }
                            catch { }
                        }
                    }
                }
            }
            return Win32.CallNextHookEx(_keyHook, nCode, wParam, lParam);
        }

        private static void CloseActiveSession(ActiveMenuSession session)
        {
            if (session == null || session.Completed) return;
            session.Completed = true;
            if (_active == session)
            {
                _active = null;
                RequestHooks(false);
            }
            try
            {
                if (session.Menu != null)
                {
                    if (session.Menu.Visible) session.Menu.Close();
                    session.Menu.Dispose();
                }
            }
            catch { }

            WriteResult(session.ReqId, true, session.ChosenAction);
        }

        private static Image ResolveAppIcon(string id, string exe, bool isDark, int px)
        {
            if (id == "explorer")
            {
                string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
                Image img = IconBank.GetExeIcon(Path.Combine(winDir, "explorer.exe"), px);
                return img ?? IconBank.DrawGlyph("folder", isDark, px);
            }
            if (id == "agy_sidepane")
                return IconBank.DrawGlyph("sidepane", isDark, px);
            if (!string.IsNullOrEmpty(exe))
            {
                Image img = IconBank.GetExeIcon(exe, px);
                if (img != null) return img;
            }
            if (id == "terminal" || id == "powershell")
                return IconBank.DrawGlyph("terminal", isDark, px);
            return IconBank.DrawGlyph("file", isDark, px);
        }

        private static void OpenMenuOnUiThread(Dictionary<string, object> req)
        {
            int reqId = GetInt(req, "id", 0);

            if (_active != null)
            {
                CloseActiveSession(_active);
            }

            bool isDark = GetStr(req, "theme", "dark") != "light";
            bool isDir = GetBool(req, "isDir", false);
            bool exists = GetBool(req, "exists", true);
            int lineNum = GetInt(req, "line", 0);

            Win32.POINT pt;
            Win32.GetCursorPos(out pt);

            int iconPx = (int)Math.Round(16 * _dpiScale);
            int padV = (int)Math.Round(4 * _dpiScale);

            Dictionary<string, Dictionary<string, object>> appsMap = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
            object appsRaw;
            if (req.TryGetValue("apps", out appsRaw) && appsRaw is IEnumerable)
            {
                foreach (object item in (IEnumerable)appsRaw)
                {
                    Dictionary<string, object> ad = item as Dictionary<string, object>;
                    if (ad != null)
                    {
                        string aid = GetStr(ad, "id");
                        if (!string.IsNullOrEmpty(aid)) appsMap[aid] = ad;
                    }
                }
            }

            ActiveMenuSession session = new ActiveMenuSession();
            session.ReqId = reqId;

            CodexMenuRenderer renderer = isDark ? DarkRenderer : LightRenderer;
            SilentContextMenuStrip menu = new SilentContextMenuStrip();
            session.Menu = menu;
            menu.Renderer = renderer;
            menu.ShowImageMargin = true;
            menu.ImageScalingSize = new Size(iconPx, iconPx);
            menu.Font = _sharedFont;
            menu.Padding = new Padding(4, 5, 4, 5);

            Func<ToolStripItemCollection, string, string, Image, bool, ToolStripMenuItem> add =
                (col, text, actId, img, en) =>
                {
                    ToolStripMenuItem mi = new ToolStripMenuItem(text);
                    mi.Image = img;
                    mi.Enabled = en;
                    mi.Padding = new Padding(4, padV, 10, padV);
                    if (!string.IsNullOrEmpty(actId))
                    {
                        mi.Tag = actId;
                        mi.Click += (s, e) =>
                        {
                            session.ChosenAction = (string)((ToolStripMenuItem)s).Tag;
                            CloseActiveSession(session);
                        };
                    }
                    col.Add(mi);
                    return mi;
                };

            Image openIco = isDir ? ResolveAppIcon("explorer", null, isDark, iconPx) : IconBank.DrawGlyph("file", isDark, iconPx);
            add(menu.Items, isDir ? "打开文件夹" : "打开文件", "open_default", openIco, exists);

            Dictionary<string, object> vsObj;
            appsMap.TryGetValue("vscode", out vsObj);
            bool vsAvail = vsObj == null || GetBool(vsObj, "available", true);
            string vsExe = GetStr(vsObj, "exe");
            string vsText = (!isDir && lineNum > 0) ? ("在 VS Code 中打开 (:" + lineNum + ")") : "在 VS Code 中打开";
            add(menu.Items, vsText, "vscode", ResolveAppIcon("vscode", vsExe, isDark, iconPx), exists && vsAvail);

            ToolStripMenuItem openWith = new ToolStripMenuItem("打开方式");
            openWith.Image = IconBank.DrawGlyph("openwith", isDark, iconPx);
            openWith.Enabled = exists;
            openWith.Padding = new Padding(4, padV, 10, padV);
            SilentDropDownMenu subDropDown = new SilentDropDownMenu();
            subDropDown.Renderer = renderer;
            subDropDown.ShowImageMargin = true;
            subDropDown.ImageScalingSize = new Size(iconPx, iconPx);
            subDropDown.Font = _sharedFont;
            subDropDown.Padding = new Padding(4, 5, 4, 5);
            openWith.DropDown = subDropDown;
            session.SubMenu = subDropDown;
            subDropDown.Opened += (s, e) =>
            {
                ToolStripDropDown dd = (ToolStripDropDown)s;
                session.SubBounds = dd.Bounds;
                session.SubVisible = true;
                Win32.ApplyWin11MenuChrome(dd.Handle, isDark);
            };
            subDropDown.Closed += (s, e) =>
            {
                session.SubVisible = false;
            };

            string[,] subItems = new string[,] {
                { "vscode", (!isDir && lineNum > 0) ? ("VS Code (:" + lineNum + ")") : "VS Code", "0" },
                { "visualstudio", "Visual Studio", "0" },
                { "antigravity", "Antigravity", "0" },
                { "agy_sidepane", "AGY 侧栏预览", "1" },
                { "github_desktop", "GitHub Desktop", "0" },
                { "default_app", "Default app", "1" },
                { "explorer", "File Explorer", "1" },
                { "terminal", "Terminal", "0" },
                { "powershell", "PowerShell", "0" },
                { "git_bash", "Git Bash", "0" }
            };

            for (int i = 0; i < subItems.GetLength(0); i++)
            {
                string sid = subItems[i, 0];
                if (isDir && sid == "agy_sidepane") continue;
                string slabel = subItems[i, 1];
                bool always = subItems[i, 2] == "1";
                Dictionary<string, object> aObj;
                appsMap.TryGetValue(sid, out aObj);
                bool avail = always || aObj == null || GetBool(aObj, "available", true);
                string aExe = GetStr(aObj, "exe");
                add(openWith.DropDown.Items, slabel, sid, ResolveAppIcon(sid, aExe, isDark, iconPx), exists && avail);
            }
            menu.Items.Add(openWith);
            menu.Items.Add(new ToolStripSeparator());

            add(menu.Items, isDir ? "打包另存为 ZIP..." : "另存为...", "save_as", IconBank.DrawGlyph("save", isDark, iconPx), exists);
            add(menu.Items, "复制路径", "copy_path", IconBank.DrawGlyph("copy", isDark, iconPx), true);
            add(menu.Items, "复制正斜杠路径", "copy_posix_path", IconBank.DrawGlyph("copy", isDark, iconPx), true);
            add(menu.Items, "复制文件内容", "copy_content", IconBank.DrawGlyph("file", isDark, iconPx), !isDir && exists);
            add(menu.Items, "在资源管理器中打开", "reveal_in_explorer", ResolveAppIcon("explorer", null, isDark, iconPx), true);

            menu.Opened += (s, e) =>
            {
                session.MainBounds = menu.Bounds;
                Win32.ApplyWin11MenuChrome(menu.Handle, isDark);
            };
            menu.Closed += (s, e) =>
            {
                _invoker.BeginInvoke((MethodInvoker)delegate { CloseActiveSession(session); });
            };

            _active = session;
            RequestHooks(true);
            menu.Show(pt.X, pt.Y);
            session.MainBounds = menu.Bounds;
        }

        [STAThread]
        public static void Main()
        {
            Win32.EnableHighDpi();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _invoker = new HiddenInvokerForm();
            IntPtr forceHandle = _invoker.Handle;
            using (Graphics g = _invoker.CreateGraphics())
            {
                _dpiScale = Math.Max(1f, g.DpiX / 96f);
            }
            _sharedFont = new Font("Microsoft YaHei UI", 9.25f, FontStyle.Regular);

            // Pre-cache explorer icon at startup
            try
            {
                int px = (int)Math.Round(16 * _dpiScale);
                string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
                IconBank.GetExeIcon(Path.Combine(winDir, "explorer.exe"), px);
            }
            catch { }

            using (ManualResetEvent hookReady = new ManualResetEvent(false))
            {
                Thread hookThread = new Thread(HookThreadMain);
                hookThread.IsBackground = true;
                hookThread.Priority = ThreadPriority.Highest;
                hookThread.Start(hookReady);
                hookReady.WaitOne(1000);
            }

            StreamReader reader = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
            _writer = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII) { AutoFlush = true };

            lock (WriterLock)
            {
                _writer.WriteLine("READY");
            }

            Thread stdinThread = new Thread(delegate ()
            {
                try
                {
                    string line;
                    while ((line = reader.ReadLine()) != null)
                    {
                        string trimmed = line.Trim();
                        if (trimmed.Length == 0) continue;
                        if (trimmed == "PING")
                        {
                            lock (WriterLock) { _writer.WriteLine("PONG"); }
                            continue;
                        }
                        if (trimmed.StartsWith("PRELOAD:"))
                        {
                            try
                            {
                                string pJson = Encoding.UTF8.GetString(Convert.FromBase64String(trimmed.Substring(8)));
                                object[] exes = Serializer.Deserialize<object[]>(pJson);
                                int px = (int)Math.Round(16 * _dpiScale);
                                if (exes != null)
                                {
                                    foreach (object e in exes)
                                    {
                                        string ep = Convert.ToString(e);
                                        if (!string.IsNullOrEmpty(ep)) IconBank.GetExeIcon(ep, px);
                                    }
                                }
                            }
                            catch { }
                            continue;
                        }
                        int reqId = 0;
                        try
                        {
                            string json = Encoding.UTF8.GetString(Convert.FromBase64String(trimmed));
                            Dictionary<string, object> req = Serializer.Deserialize<Dictionary<string, object>>(json);
                            reqId = GetInt(req, "id", 0);
                            _invoker.BeginInvoke((MethodInvoker)delegate
                            {
                                try { OpenMenuOnUiThread(req); }
                                catch (Exception uiEx) { WriteResult(reqId, false, "", uiEx.Message); }
                            });
                        }
                        catch (Exception ex)
                        {
                            WriteResult(reqId, false, "", ex.Message);
                        }
                    }
                }
                catch { }
                finally
                {
                    if (_hookThreadId != 0)
                        Win32.PostThreadMessage(_hookThreadId, Win32.WM_QUIT, IntPtr.Zero, IntPtr.Zero);
                    try
                    {
                        _invoker.BeginInvoke((MethodInvoker)delegate
                        {
                            if (_active != null) CloseActiveSession(_active);
                            Application.ExitThread();
                        });
                    }
                    catch { Environment.Exit(0); }
                }
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            Application.Run();
        }
    }
}
