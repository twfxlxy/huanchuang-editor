using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace HuanChuang
{
    /// <summary>环创编辑神器 轻量版：用 Windows 自带的 Edge WebView2 显示同一套界面（Claude 写，2026-11-21）。</summary>
    internal static class Program
    {
        // Evergreen bootstrapper (Microsoft's official short link).
        internal const string RuntimeDownload = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => ShowCrash(e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) => ShowCrash(e.ExceptionObject as Exception);

            if (!File.Exists(Path.Combine(AppPaths.AppDir, "index.html")))
            {
                MessageBox.Show("程序文件不完整（缺少 app\\index.html）。\n\n请把整个程序文件夹一起复制，不要只拷图标，也不要改「程序文件」里的东西。",
                    Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            string runtime = null;
            try { runtime = CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch (WebView2RuntimeNotFoundException) { }
            catch (DllNotFoundException)
            {
                MessageBox.Show("程序文件不完整（缺少 WebView2Loader.dll）。\n\n请把整个程序文件夹一起复制。", Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            catch (Exception) { }
            if (string.IsNullOrEmpty(runtime))
            {
                var answer = MessageBox.Show(
                    "这台电脑缺少 Windows 自带的「Microsoft Edge WebView2」组件，所以打不开。\n\n" +
                    "Windows 10 / 11 一般都自带，装一下就好（免费，几分钟）：点「是」打开微软官方下载页，装好后再双击本程序。\n\n" +
                    "如果是 Windows 7 等老系统，请向发给你的人要「完整版」。",
                    Application.ProductName, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (answer == DialogResult.Yes) { try { Process.Start(RuntimeDownload); } catch { } }
                return;
            }
            Application.Run(new MainForm());
        }

        private static void ShowCrash(Exception error)
        {
            try
            {
                Directory.CreateDirectory(AppPaths.UserData);
                File.AppendAllText(Path.Combine(AppPaths.UserData, "错误记录.txt"), Iso.Now() + "\r\n" + error + "\r\n\r\n");
            }
            catch { }
            MessageBox.Show("程序遇到意外问题：" + (error != null ? error.Message : "未知错误") + "\n\n作品会自动保存；如果界面没有反应，请关掉程序再打开。",
                Application.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    /// <summary>Same data locations as the Electron versions, so works and product memory carry over.</summary>
    internal static class AppPaths
    {
        public static readonly string ExeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
        public static readonly string AppDir = Path.Combine(ExeDir, "app");
        public static readonly string Root = Presets.ProgramRoot(ExeDir);
        public static readonly string UserData = ComputeUserData();
        public static readonly string RegistryFile = Path.Combine(ComputeRegistryBase(), "产品记录.json");
        public const string HostName = "app.huanchuang";
        public const string StartUrl = "https://" + HostName + "/index.html";

        private static string Env(string name) { var v = Environment.GetEnvironmentVariable(name); return string.IsNullOrWhiteSpace(v) ? null : v; }
        private static string AppData { get { return Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData); } }

        private static bool IsHandcopy { get { return string.Equals(Application.ProductName, "手抄报编辑神器", StringComparison.Ordinal); } }

        private static string StorageBase(string baseDir)
        {
            return IsHandcopy ? Path.Combine(baseDir, "手抄报编辑神器") : baseDir;
        }

        private static string ComputeUserData()
        {
            string explicitDir = Env("DECOR_USER_DATA_DIR");
            if (explicitDir != null) return Path.GetFullPath(explicitDir);
            string key = "blank";
            try
            {
                var file = new FileInfo(Path.Combine(ExeDir, Presets.ProductFile));
                if (file.Exists && (file.Attributes & FileAttributes.ReparsePoint) == 0 && file.Length <= 8 * 1024 * 1024)
                {
                    var raw = Presets.Peek(ExeDir);
                    string id = Presets.ProductId(raw);
                    if (id != null && Regex.IsMatch(id, "^[a-f0-9-]{36}$")) key = id;
                }
            }
            catch { }
            return Path.Combine(StorageBase(Env("DECOR_TEST_DATA_ROOT") ?? AppData), "天行者预设交付", key);
        }

        private static string ComputeRegistryBase()
        {
            string explicitDir = Env("DECOR_USER_DATA_DIR");
            if (explicitDir != null) return Path.GetFullPath(explicitDir);
            return Path.Combine(StorageBase(Env("DECOR_TEST_DATA_ROOT") ?? AppData), "天行者预设交付");
        }
    }
}
