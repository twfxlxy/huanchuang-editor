using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace HuanChuang
{
    /// <summary>Answers window.desktop calls from bridge.js. Port of the ipcMain handlers in electron/main.cjs.
    /// Dialogs run on the UI thread; file work runs on the thread pool; replies go back on the UI thread.</summary>
    public sealed class HostApi
    {
        private const long MaxProjectBytes = 256L * 1024 * 1024;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private readonly MainForm form;
        private readonly CoreWebView2 core;
        private readonly WorkStore works;
        private readonly ProductRegistry products;
        private readonly SemaphoreSlim autosaveGate = new SemaphoreSlim(1, 1);

        public HostApi(MainForm form, CoreWebView2 core)
        {
            this.form = form;
            this.core = core;
            works = new WorkStore(Path.Combine(AppPaths.UserData, "works"));
            products = new ProductRegistry(AppPaths.RegistryFile, AppPaths.Root);
        }

        public void PostEvent(string name)
        {
            var o = new MiniJson.JsonObject();
            o["ev"] = name;
            core.PostWebMessageAsString(MiniJson.Serialize(o));
        }

        public void FlushBeforeExit()
        {
            try { Task.WaitAll(new[] { works.Flush(), autosaveGate.WaitAsync() }, 15000); } catch { }
        }

        public async void Handle(CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!e.Source.StartsWith("https://" + AppPaths.HostName + "/", StringComparison.OrdinalIgnoreCase)) return;
            object id = null;
            try
            {
                var request = MiniJson.ParseObject(e.TryGetWebMessageAsString());
                id = request.ContainsKey("id") ? request["id"] : null;
                string method = MiniJson.Str(request, "m");
                var args = MiniJson.Arr(request, "a") ?? new List<object>();
                var paths = new List<string>();
                if (method == "importDropped" && e.AdditionalObjects != null)
                    foreach (var item in e.AdditionalObjects) { var file = item as CoreWebView2File; if (file != null && !string.IsNullOrEmpty(file.Path)) paths.Add(file.Path); }
                object result = await Dispatch(method, args, paths);
                Reply(id, true, result, null);
            }
            catch (Exception error)
            {
                var inner = error is AggregateException && error.InnerException != null ? error.InnerException : error;
                Reply(id, false, null, inner is UserError ? inner.Message : inner.Message);
            }
        }

        private void Reply(object id, bool ok, object result, string message)
        {
            var o = new MiniJson.JsonObject();
            o["id"] = id;
            o["ok"] = ok;
            if (ok) o["r"] = result; else o["e"] = message;
            try { core.PostWebMessageAsString(MiniJson.Serialize(o)); } catch (InvalidOperationException) { /* window already closing */ }
        }

        private static object Arg(List<object> args, int i) { return i < args.Count ? args[i] : null; }
        private static string ArgStr(List<object> args, int i) { return Arg(args, i) as string; }
        private static MiniJson.JsonObject ArgObj(List<object> args, int i) { return Arg(args, i) as MiniJson.JsonObject; }
        private static bool ArgBool(List<object> args, int i) { var v = Arg(args, i); return v is bool && (bool)v; }

        private async Task<object> Dispatch(string method, List<object> args, List<string> droppedPaths)
        {
            switch (method)
            {
                case "readPreset": return await Task.Run(() => ReadPreset());
                case "listProducts": return await Task.Run(() => (object)products.List());
                case "openProduct": { string id = ArgStr(args, 0); return await Task.Run(() => (object)products.Open(id)); }
                case "pickProduct": return await PickProduct();
                case "relocateProduct":
                    {
                        string id = ArgStr(args, 0);
                        return await Task.Run(() => (object)products.Relocate(id, title => (string)form.Invoke(new Func<string>(() => PickFolders(title, false).FirstOrDefault()))));
                    }
                case "forgetProduct": { string id = ArgStr(args, 0); await Task.Run(() => products.Forget(id)); return null; }
                case "exportDeliveryPreset": return await ExportDeliveryPreset(ArgObj(args, 0));
                case "listWorks": return await works.List(ArgBool(args, 0));
                case "readWork": return await works.Read(ArgStr(args, 0));
                case "writeWork": return await works.Write(ArgObj(args, 0));
                case "trashWork": return await works.Trash(ArgStr(args, 0));
                case "restoreWork": return await works.Restore(ArgStr(args, 0));
                case "workMigrationDone": return await works.MigrationDone();
                case "markWorkMigrationDone": return await works.MarkMigrationDone();
                case "setFullscreen":
                    if (!(Arg(args, 0) is bool)) throw new UserError("全屏设置无效。");
                    form.SetFullscreen((bool)Arg(args, 0));
                    return form.IsFullscreen;
                case "isFullscreen": return form.IsFullscreen;
                case "setCloseGuard": form.CloseGuard = ArgBool(args, 0); return null;
                case "closeWindow":
                    await works.Flush();
                    form.AllowClose = true;
                    form.BeginInvoke(new Action(() => form.Close()));
                    return null;
                case "pickImages": return await PickImages();
                case "pickImageDirectory":
                    {
                        var dirs = PickFolders("选择素材文件夹（含子文件夹中的 PNG / JPG）", false);
                        if (dirs.Count == 0) return EmptyDirectory();
                        return await ImportInputs(dirs.Take(1).ToList(), false);
                    }
                case "pickImageDirectories":
                    {
                        var dirs = PickFolders("选择一个或多个素材文件夹（含子文件夹中的 PNG / JPG）", true);
                        if (dirs.Count == 0) return EmptyDirectory();
                        return await ImportInputs(dirs, true);
                    }
                case "importDropped": return await ImportDropped(droppedPaths, ArgBool(args, 0));
                case "openProject": return await OpenProject();
                case "saveProject": return await SaveProject(ArgObj(args, 0));
                case "exportPng": return await ExportPng(ArgObj(args, 0));
                case "exportPdf": return await ExportPdf(ArgObj(args, 0));
                case "saveDefaultTemplate": return await SaveDefaultTemplate(ArgObj(args, 0));
                case "saveAutosave": await SaveAutosave(ArgStr(args, 0)); return null;
                case "loadAutosave": return await LoadAutosave();
                default: throw new UserError("不支持的操作：" + method);
            }
        }

        // ---- presets & products ------------------------------------------------------
        private static object ReadPreset()
        {
            string file = Path.Combine(AppPaths.ExeDir, Presets.ProductFile);
            var result = new MiniJson.JsonObject();
            if (!File.Exists(file)) return result;
            try
            {
                result["format"] = MiniJson.Str(Presets.Peek(AppPaths.ExeDir), "format");
                result["content"] = Presets.Load(AppPaths.ExeDir);
            }
            catch (Exception error) { result["error"] = "预设无法载入：" + error.Message + "。已打开空白工作台。"; }
            return result;
        }

        private async Task<object> PickProduct()
        {
            var dir = PickFolders("选择产品文件夹（里面有「预设.decor.json」）", false).FirstOrDefault();
            if (dir == null) return null;
            var ids = await Task.Run(() => products.Register(dir));
            if (ids.Count == 0) throw new UserError("这个文件夹里没有找到产品：产品文件夹里应有「预设.decor.json」。");
            var o = new MiniJson.JsonObject();
            o["ids"] = ids.Cast<object>().ToList();
            return o;
        }

        private async Task<object> ExportDeliveryPreset(MiniJson.JsonObject payload)
        {
            string content = ProjectContent(MiniJson.Str(payload, "content"));
            var root = PickFolders("选择空的预设输出文件夹", false).FirstOrDefault();
            if (root == null) return null;
            return await Task.Run<object>(() =>
            {
                if (Directory.EnumerateFileSystemEntries(root).Any()) throw new UserError("请选择空文件夹，避免覆盖已有文件。");
                var project = MiniJson.ParseObject(content);
                Directory.CreateDirectory(Path.Combine(root, "素材"));
                var items = (MiniJson.Arr(project, "assets") ?? new List<object>()).OfType<MiniJson.JsonObject>().ToList();
                var reference = MiniJson.Obj(project, "referenceImage");
                if (reference != null) items.Add(reference);
                for (int i = 0; i < items.Count; i++)
                {
                    var a = items[i];
                    string mime; byte[] bytes;
                    if (!TryDecodeDataUrl(MiniJson.Str(a, "dataUrl"), out mime, out bytes) || (mime != "image/png" && mime != "image/jpeg")) throw new UserError("素材图片无效");
                    string filename = "素材/" + (i + 1).ToString("000") + (mime == "image/png" ? ".png" : ".jpg");
                    using (var fs = new FileStream(Path.Combine(root, filename.Replace('/', '\\')), FileMode.CreateNew)) fs.Write(bytes, 0, bytes.Length);
                    a.Remove("dataUrl");
                    a["file"] = filename;
                }
                var preset = new MiniJson.JsonObject();
                preset["format"] = "tianxing-decor-preset";
                preset["version"] = 1d;
                preset["productId"] = Guid.NewGuid().ToString("D");
                preset["project"] = project;
                using (var fs = new FileStream(Path.Combine(root, Presets.ProductFile), FileMode.CreateNew))
                {
                    var bytes = Utf8.GetBytes(MiniJson.Serialize(preset));
                    fs.Write(bytes, 0, bytes.Length);
                }
                var o = new MiniJson.JsonObject(); o["path"] = root; return o;
            });
        }

        // ---- images -----------------------------------------------------------------------
        private static object EmptyDirectory()
        {
            var o = new MiniJson.JsonObject();
            o["images"] = new List<object>();
            o["libraryName"] = "";
            return o;
        }

        private async Task<object> PickImages()
        {
            string[] files;
            using (var dialog = new OpenFileDialog { Title = "导入原始图片", Multiselect = true, Filter = "PNG / JPG 图片|*.png;*.jpg;*.jpeg", RestoreDirectory = true })
            {
                if (dialog.ShowDialog(form) != DialogResult.OK) return new List<object>();
                files = dialog.FileNames;
            }
            var read = await Task.Run(() => ImageFiles.Read(files, null, null, true));
            ShowFailures(read);
            return read.Images;
        }

        private async Task<object> ImportInputs(List<string> paths, bool includeRootName)
        {
            var collected = await Task.Run(() => ImageFiles.Collect(paths, includeRootName));
            var relative = collected.Files.ToDictionary(f => f.Key, f => f.Value, StringComparer.OrdinalIgnoreCase);
            var read = await Task.Run(() => ImageFiles.Read(collected.Files.Select(f => f.Key).ToList(), relative, collected.Failures, false));
            ShowFailures(read);
            var o = new MiniJson.JsonObject();
            o["images"] = read.Images;
            o["libraryName"] = collected.SingleDirectory != null ? Path.GetFileName(collected.SingleDirectory)
                : collected.Directories.Count > 1 ? collected.Directories.Count + " 个文件夹的素材" : "拖入的素材";
            if (collected.SingleDirectory != null)
            {
                string templateFile = Path.Combine(collected.SingleDirectory, "默认版式.decor.json");
                if (File.Exists(templateFile))
                {
                    try
                    {
                        var info = new FileInfo(templateFile);
                        if ((info.Attributes & FileAttributes.ReparsePoint) != 0) throw new UserError("模板不是普通文件。");
                        if (info.Length > MaxProjectBytes) throw new UserError("默认版式超过 256 MB。");
                        o["templateContent"] = ProjectContent(await Task.Run(() => File.ReadAllText(templateFile, Utf8)));
                    }
                    catch (Exception error) { o["templateError"] = "默认版式无法读取：" + error.Message; }
                }
            }
            return o;
        }

        private void ShowFailures(ImageFiles.ReadResult read)
        {
            if (read.Failures.Count == 0) return;
            string detail = string.Join("\n", read.Failures.Take(40)) + (read.Failures.Count > 40 ? "\n另有 " + (read.Failures.Count - 40) + " 项，请分批重试。" : "");
            MessageBox.Show(form, "已导入 " + read.Images.Count + " 张图片，有 " + read.Failures.Count + " 项读取提示。\n\n" + detail, "部分内容未能导入", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private async Task<object> ImportDropped(List<string> paths, bool singleImage)
        {
            if (singleImage)
            {
                if (paths.Count != 1 || !Path.IsPathRooted(paths[0])) throw new UserError("参考图请只拖入一张 PNG / JPG 图片。");
                if (!File.Exists(paths[0]) || FileUtil.IsLinkOrMissing(paths[0]) || ImageFiles.MimeFor(paths[0]) == null) throw new UserError("参考图只接受一张 PNG / JPG 图片，不读取文件夹。");
            }
            if (paths.Count == 0) throw new UserError("没有读到拖入的文件，请再拖一次，或用「导入文件夹」。");
            if (paths.Count == 1 && Directory.Exists(paths[0]) && !FileUtil.IsLinkOrMissing(paths[0]))
            {
                var ids = await Task.Run(() => products.Register(paths[0]));
                if (ids.Count > 0)
                {
                    var o = EmptyDirectory() as MiniJson.JsonObject;
                    o["productIds"] = ids.Cast<object>().ToList();
                    return o;
                }
            }
            return await ImportInputs(paths, true);
        }

        // ---- project files & exports -------------------------------------------------------
        private static string ProjectContent(string value)
        {
            if (value == null || Utf8.GetByteCount(value) > MaxProjectBytes) throw new UserError("方案文件过大（上限 256 MB），请分成多个方案。");
            string t = value.Trim();
            if (t.Length < 2 || (t[0] != '{' && t[0] != '[') || (t[t.Length - 1] != '}' && t[t.Length - 1] != ']')) throw new UserError("方案文件不是有效的 JSON。");
            return value;
        }

        private static string CleanName(string value, string extension)
        {
            if (value == null) throw new UserError("请填写文件名。");
            string name = Path.GetFileName(value.Replace('/', '\\'));
            var sb = new StringBuilder();
            foreach (char c in name) sb.Append("<>:\"/\\|?*".IndexOf(c) >= 0 || c < 32 ? '_' : c);
            name = sb.ToString();
            if (name.Length > 160) name = name.Substring(0, 160);
            name = name.Trim();
            if (name.Length == 0) name = Application.ProductName == "手抄报编辑神器" ? "手抄报草稿" : "环创方案";
            return name.EndsWith(extension, StringComparison.OrdinalIgnoreCase) ? name : name + extension;
        }

        private string AskSavePath(string title, string defaultName, string filter)
        {
            var test = TestEnv("DECOR_TEST_SAVE_DIR");
            if (test != null) { Directory.CreateDirectory(test); return Path.Combine(test, defaultName); }
            using (var dialog = new SaveFileDialog { Title = title, FileName = defaultName, Filter = filter, OverwritePrompt = true, RestoreDirectory = true })
                return dialog.ShowDialog(form) == DialogResult.OK ? dialog.FileName : null;
        }

        private static object PathResult(string path) { var o = new MiniJson.JsonObject(); o["path"] = path; return o; }

        private async Task<object> OpenProject()
        {
            string file;
            string title = Application.ProductName == "手抄报编辑神器" ? "打开手抄报作品文件" : "打开环创方案";
            string filter = Application.ProductName == "手抄报编辑神器" ? "作品文件|*.json" : "环创方案|*.json";
            using (var dialog = new OpenFileDialog { Title = title, Filter = filter, RestoreDirectory = true })
            {
                if (dialog.ShowDialog(form) != DialogResult.OK) return null;
                file = dialog.FileName;
            }
            return await Task.Run<object>(() =>
            {
                if (new FileInfo(file).Length > MaxProjectBytes) throw new UserError("方案文件超过 256 MB。");
                var o = new MiniJson.JsonObject();
                o["path"] = file;
                o["content"] = ProjectContent(File.ReadAllText(file, Utf8));
                return o;
            });
        }

        private async Task<object> SaveProject(MiniJson.JsonObject payload)
        {
            string content = ProjectContent(MiniJson.Str(payload, "content"));
            bool handcopy = Application.ProductName == "手抄报编辑神器";
            string target = AskSavePath(handcopy ? "保存手抄报作品（包含图片）" : "保存环创方案（包含原始图片）",
                CleanName(MiniJson.Str(payload, "name"), ".json"), handcopy ? "作品文件|*.json" : "环创方案|*.json");
            if (target == null) return null;
            await Task.Run(() => FileUtil.AtomicWrite(target, Utf8.GetBytes(content)));
            return PathResult(target);
        }

        private static bool TryDecodeDataUrl(string dataUrl, out string mime, out byte[] bytes)
        {
            mime = null; bytes = null;
            if (dataUrl == null || !dataUrl.StartsWith("data:", StringComparison.Ordinal)) return false;
            int comma = dataUrl.IndexOf(',');
            if (comma < 0) return false;
            string head = dataUrl.Substring(5, comma - 5);
            if (!head.EndsWith(";base64", StringComparison.Ordinal)) return false;
            mime = head.Substring(0, head.Length - 7);
            try { bytes = Convert.FromBase64String(dataUrl.Substring(comma + 1).Replace("\r", "").Replace("\n", "")); return true; }
            catch (FormatException) { return false; }
        }

        private async Task<object> ExportPng(MiniJson.JsonObject payload)
        {
            string mime; byte[] bytes;
            string dataUrl = MiniJson.Str(payload, "dataUrl");
            if (dataUrl != null && dataUrl.Length > MaxProjectBytes * 1.4) throw new UserError("导出图片过大，请降低预览导出分辨率。");
            if (!TryDecodeDataUrl(dataUrl, out mime, out bytes) || mime != "image/png") throw new UserError("导出内容不是有效的 PNG 图片。");
            if (bytes.Length < 8 || bytes[0] != 0x89 || bytes[1] != 0x50 || bytes[2] != 0x4E || bytes[3] != 0x47) throw new UserError("PNG 文件头无效。");
            string target = AskSavePath("导出摆放参考图（不是 1:1 打印文件）", CleanName(MiniJson.Str(payload, "name"), ".png"), "PNG 图片|*.png");
            if (target == null) return null;
            await Task.Run(() => FileUtil.AtomicWrite(target, bytes));
            return PathResult(target);
        }

        private async Task<object> ExportPdf(MiniJson.JsonObject payload)
        {
            string base64 = MiniJson.Str(payload, "base64");
            if (base64 == null || base64.Length > MaxProjectBytes * 1.4) throw new UserError("PDF 内容无效或超过 256 MB。");
            byte[] bytes;
            try { bytes = Convert.FromBase64String(base64.Replace("\r", "").Replace("\n", "")); }
            catch (FormatException) { throw new UserError("PDF 内容无效或超过 256 MB。"); }
            if (bytes.Length < 5 || Encoding.ASCII.GetString(bytes, 0, 5) != "%PDF-") throw new UserError("PDF 文件头无效。");
            string target = AskSavePath("保存实际尺寸打印 PDF", CleanName(MiniJson.Str(payload, "name"), ".pdf"), "PDF 打印文件|*.pdf");
            if (target == null) return null;
            await Task.Run(() => FileUtil.AtomicWrite(target, bytes));
            return PathResult(target);
        }

        private async Task<object> SaveDefaultTemplate(MiniJson.JsonObject payload)
        {
            string content = ProjectContent(MiniJson.Str(payload, "content"));
            var dir = PickFolders("选择保存默认版式的素材文件夹", false).FirstOrDefault();
            if (dir == null) return null;
            string target = Path.Combine(dir, "默认版式.decor.json");
            if (File.Exists(target))
            {
                var answer = MessageBox.Show(form, "该文件夹已有默认版式，是否替换？\n\n" + target, "替换默认版式", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
                if (answer != DialogResult.Yes) return null;
            }
            await Task.Run(() => FileUtil.AtomicWrite(target, Utf8.GetBytes(content)));
            return PathResult(target);
        }

        private async Task SaveAutosave(string content)
        {
            string checkedContent = ProjectContent(content);
            string output = Path.Combine(AppPaths.UserData, "autosave.json");
            await autosaveGate.WaitAsync().ConfigureAwait(false);
            try { await Task.Run(() => { Directory.CreateDirectory(AppPaths.UserData); FileUtil.AtomicWrite(output, Utf8.GetBytes(checkedContent)); }).ConfigureAwait(false); }
            finally { autosaveGate.Release(); }
        }

        private static async Task<object> LoadAutosave()
        {
            string file = Path.Combine(AppPaths.UserData, "autosave.json");
            return await Task.Run<object>(() =>
            {
                if (!File.Exists(file)) return null;
                if (new FileInfo(file).Length > MaxProjectBytes) throw new UserError("自动保存文件超过 256 MB。");
                return ProjectContent(File.ReadAllText(file, Utf8));
            });
        }

        // ---- dialogs (UI thread) -----------------------------------------------------------------
        // Test hooks for the automated Windows acceptance run only (never set on teachers' PCs):
        // DECOR_TEST_PICK_FOLDER answers folder pickers; DECOR_TEST_SAVE_DIR answers save dialogs.
        private static string TestEnv(string name) { var v = Environment.GetEnvironmentVariable(name); return string.IsNullOrWhiteSpace(v) ? null : v; }

        private List<string> PickFolders(string title, bool multiple)
        {
            var test = TestEnv("DECOR_TEST_PICK_FOLDER");
            if (test != null) return test.Split('|').Where(Directory.Exists).Take(multiple ? 300 : 1).ToList();
            return FolderPicker.Pick(form.Handle, title, multiple);
        }
    }
}
