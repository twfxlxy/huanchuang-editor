using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace HuanChuang
{
    public sealed class MainForm : Form
    {
        private readonly WebView2 web;
        private HostApi api;
        internal bool CloseGuard;
        internal bool AllowClose;
        private bool fullscreen;
        private FormWindowState savedState;
        private FormBorderStyle savedBorder;
        private Rectangle savedBounds;

        public MainForm()
        {
            Text = Application.ProductName;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            BackColor = Color.FromArgb(0xF3, 0xF1, 0xEA);
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            double scale = DeviceDpi / 96.0;
            int w = Math.Min((int)(1440 * scale), (int)(area.Width * 0.94)), h = Math.Min((int)(950 * scale), (int)(area.Height * 0.94));
            Bounds = new Rectangle(area.Left + (area.Width - w) / 2, area.Top + (area.Height - h) / 2, w, h);
            MinimumSize = new Size(Math.Min((int)(1100 * scale), area.Width), Math.Min((int)(720 * scale), area.Height));
            if (area.Width < 1300 * scale || area.Height < 800 * scale) WindowState = FormWindowState.Maximized;
            if (Environment.GetEnvironmentVariable("DECOR_TEST_HIDDEN") == "1")
            {
                ShowInTaskbar = false;
                Opacity = 0;
                Bounds = new Rectangle(-w * 2, -h * 2, w, h);
            }

            web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
            Controls.Add(web);
            Load += async (s, e) => await InitAsync();
            FormClosing += OnFormClosing;
            KeyPreview = true;
        }

        private async Task InitAsync()
        {
            try
            {
                Directory.CreateDirectory(AppPaths.UserData);
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(AppPaths.UserData, "WebView2"));
                await web.EnsureCoreWebView2Async(env);
                var core = web.CoreWebView2;
                var settings = core.Settings;
                settings.AreDefaultContextMenusEnabled = false;
                settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("DECOR_DEVTOOLS") == "1";
                settings.IsStatusBarEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.IsGeneralAutofillEnabled = false;
                settings.IsPasswordAutosaveEnabled = false;
                settings.AreHostObjectsAllowed = false;
                settings.IsWebMessageEnabled = true;
                settings.AreDefaultScriptDialogsEnabled = false;

                core.SetVirtualHostNameToFolderMapping(AppPaths.HostName, AppPaths.AppDir, CoreWebView2HostResourceAccessKind.Allow);
                await core.AddScriptToExecuteOnDocumentCreatedAsync(ReadBridge());

                api = new HostApi(this, core);
                core.WebMessageReceived += (s, e) => api.Handle(e);
                core.NavigationStarting += (s, e) => { if (!e.Uri.StartsWith("https://" + AppPaths.HostName + "/", StringComparison.OrdinalIgnoreCase)) e.Cancel = true; };
                core.NewWindowRequested += (s, e) => { e.Handled = true; };
                core.PermissionRequested += (s, e) => { e.State = CoreWebView2PermissionState.Deny; };
                core.DownloadStarting += (s, e) => { e.Cancel = true; };
                core.ScriptDialogOpening += OnScriptDialog;
                core.ContainsFullScreenElementChanged += (s, e) => SetFullscreen(core.ContainsFullScreenElement);
                core.DocumentTitleChanged += (s, e) => { if (!string.IsNullOrWhiteSpace(core.DocumentTitle)) Text = core.DocumentTitle; };
                core.ProcessFailed += (s, e) =>
                {
                    if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited && e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive
                        && e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
                    BeginInvoke(new Action(() =>
                    {
                        MessageBox.Show(this, "页面意外退出了。点「确定」重新打开；已自动保存的作品在左侧「我的作品」里。", Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        try { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) { AllowClose = true; Application.Restart(); Close(); } else core.Reload(); } catch { }
                    }));
                };
                core.Navigate(AppPaths.StartUrl);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                MessageBox.Show(this, "这台电脑缺少「Microsoft Edge WebView2」组件。请安装后再打开，或者向发给你的人要「完整版」。", Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                AllowClose = true; Close();
            }
            catch (Exception error)
            {
                MessageBox.Show(this, "程序没能启动：" + error.Message + "\n\n可以关掉再试一次；如果总是这样，请向发给你的人要「完整版」。", Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                AllowClose = true; Close();
            }
        }

        private static string ReadBridge()
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("bridge.js"))
            {
                if (stream == null) throw new InvalidOperationException("程序缺少 bridge.js");
                using (var reader = new StreamReader(stream, System.Text.Encoding.UTF8)) return reader.ReadToEnd();
            }
        }

        private void OnScriptDialog(object sender, CoreWebView2ScriptDialogOpeningEventArgs e)
        {
            var deferral = e.GetDeferral();
            BeginInvoke(new Action(() =>
            {
                try
                {
                    switch (e.Kind)
                    {
                        case CoreWebView2ScriptDialogKind.Alert:
                            MessageBox.Show(this, e.Message, Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                            e.Accept();
                            break;
                        case CoreWebView2ScriptDialogKind.Confirm:
                        case CoreWebView2ScriptDialogKind.Beforeunload:
                            if (MessageBox.Show(this, e.Message, Application.ProductName, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) == DialogResult.OK) e.Accept();
                            break;
                        default:
                            break; // prompt is not used by the app
                    }
                }
                finally { deferral.Complete(); }
            }));
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (AllowClose || api == null || !CloseGuard) { api?.FlushBeforeExit(); return; }
            e.Cancel = true;
            api.PostEvent("close-requested");
        }

        internal bool IsFullscreen { get { return fullscreen; } }

        internal void SetFullscreen(bool on)
        {
            if (on == fullscreen) return;
            if (on)
            {
                savedState = WindowState;
                savedBorder = FormBorderStyle;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                savedBounds = Bounds;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = Screen.FromControl(this).Bounds;
                TopMost = true;
            }
            else
            {
                TopMost = false;
                FormBorderStyle = savedBorder;
                Bounds = savedBounds;
                WindowState = savedState;
            }
            fullscreen = on;
        }
    }
}
