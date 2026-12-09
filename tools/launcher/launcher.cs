// 交付包根目录的启动器：只负责打开同目录「程序文件」里的主程序。
// 预设、素材和作品数据仍按真实程序所在目录查找，所以产品预设留在「程序文件」里。
// 用 Windows 自带的 .NET Framework 4 编译器编译（见 生成启动器.cmd），不需要安装任何东西。
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

#if HANDCOPY
[assembly: System.Reflection.AssemblyTitle("手抄报编辑神器")]
[assembly: System.Reflection.AssemblyProduct("手抄报编辑神器")]
[assembly: System.Reflection.AssemblyVersion("1.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.1.0.0")]
#else
[assembly: System.Reflection.AssemblyTitle("环创编辑神器")]
[assembly: System.Reflection.AssemblyProduct("环创编辑神器")]
#endif

static class Launcher
{
    [STAThread]
    static void Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string appName = "环创编辑神器";
#if HANDCOPY
        appName = "手抄报编辑神器";
#endif
        string title = appName;
        string app = Path.Combine(Path.Combine(root, "程序文件"), appName + ".exe");
        if (!File.Exists(app))
        {
            MessageBox.Show("没有找到「程序文件」文件夹里的程序。\n\n请把整个文件夹一起复制，不要只拷这个图标；也不要改「程序文件」的名字。",
                title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        ProcessStartInfo start = new ProcessStartInfo(app);
        start.WorkingDirectory = Path.GetDirectoryName(app);
        start.UseShellExecute = false;
        string joined = "";
        foreach (string a in args) joined += "\"" + a.Replace("\"", "") + "\" ";
        start.Arguments = joined.Trim();
        try { Process.Start(start); }
        catch (Exception error) { MessageBox.Show("程序没能启动：" + error.Message, title, MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}
