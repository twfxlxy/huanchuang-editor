using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace HuanChuang
{
    /// <summary>Loads a product folder (预设.decor.json + relative images) into a project JSON with embedded images.
    /// Same checks as electron/main.cjs loadPresetFromDir.</summary>
    public static class Presets
    {
        public const string ProductFile = "预设.decor.json";
        private const long MaxPresetBytes = 8L * 1024 * 1024;
        private static readonly Regex Uuid = new Regex("^[a-f0-9-]{36}$");
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

        public static MiniJson.JsonObject Peek(string dir)
        {
            string file = Path.Combine(dir, ProductFile);
            var info = new FileInfo(file);
            if (!info.Exists) throw new FileNotFoundException("没有预设", file);
            if ((info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length > MaxPresetBytes) throw new UserError("预设不是普通文件或超过 8 MB");
            MiniJson.JsonObject raw;
            try { raw = MiniJson.ParseObject(File.ReadAllText(file, Utf8)); }
            catch (FormatException e) { throw new UserError("预设不是有效的 JSON：" + e.Message); }
            var project = MiniJson.Obj(raw, "project");
            string format = MiniJson.Str(raw, "format");
            if ((format != "tianxing-decor-preset" && format != "tianxing-handcopy-preset") || MiniJson.Num(raw, "version") != 1 || !Uuid.IsMatch(MiniJson.Str(raw, "productId") ?? "")
                || project == null || MiniJson.Arr(project, "assets") == null) throw new UserError("预设格式或版本不支持");
            return raw;
        }

        public static string ProductId(MiniJson.JsonObject raw) { return MiniJson.Str(raw, "productId"); }
        public static string Name(MiniJson.JsonObject raw, string fallback) { return MiniJson.Str(MiniJson.Obj(raw, "project"), "name") ?? fallback; }

        public static string Load(string root)
        {
            var raw = Peek(root);
            var project = MiniJson.Obj(raw, "project");
            var assets = MiniJson.Arr(project, "assets");
            if (assets.Count > ImageFiles.MaxImageCount) throw new UserError("素材数量超过上限");
            var items = assets.OfType<MiniJson.JsonObject>().ToList();
            var reference = MiniJson.Obj(project, "referenceImage");
            if (reference != null) items.Add(reference);
            string realRoot = Path.GetFullPath(root).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            long total = 0;
            foreach (var a in items)
            {
                string rel = MiniJson.Str(a, "file");
                if (rel == null || Path.IsPathRooted(rel) || rel.Split('\\', '/').Contains("..")) throw new UserError("素材路径无效");
                string full = Path.GetFullPath(Path.Combine(root, rel));
                if (!full.StartsWith(realRoot, StringComparison.OrdinalIgnoreCase)) throw new UserError("素材路径超出产品目录");
                var info = new FileInfo(full);
                if (!info.Exists) throw new UserError("缺少素材文件：" + rel);
                if ((info.Attributes & FileAttributes.ReparsePoint) != 0) throw new UserError("素材路径超出产品目录");
                total += info.Length;
                if (info.Length > ImageFiles.MaxImageBytes || total > ImageFiles.MaxImportBytes) throw new UserError("素材文件大小超过上限");
                byte[] bytes = File.ReadAllBytes(full);
                int[] size = ImageFiles.Size(bytes);
                double? pw = MiniJson.Num(a, "pixelWidth"), ph = MiniJson.Num(a, "pixelHeight");
                if (size == null || pw != size[0] || ph != size[1]) throw new UserError("素材损坏或尺寸不匹配：" + rel);
                string mime = MiniJson.Str(a, "mime") ?? ImageFiles.MimeFor(rel) ?? "image/png";
                a.Remove("file");
                a["dataUrl"] = ImageFiles.DataUrl(mime, bytes);
            }
            return MiniJson.Serialize(project);
        }

        /// <summary>Folder the teacher sees: the launcher sits beside 程序文件\.</summary>
        public static string ProgramRoot(string exeDir)
        {
            string dir = exeDir.TrimEnd('\\', '/');
            return Path.GetFileName(dir) == "程序文件" ? Path.GetDirectoryName(dir) : dir;
        }
    }

    /// <summary>Port of electron/products.cjs: products in 程序根目录\产品\, remembered by productId, found again after moving.</summary>
    public sealed class ProductRegistry
    {
        private static readonly Regex Uuid = new Regex("^[a-f0-9-]{36}$");
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private readonly string registryFile, root, productsDir;
        private List<MiniJson.JsonObject> cache;
        private readonly object sync = new object();

        public ProductRegistry(string registryFile, string root)
        {
            this.registryFile = registryFile;
            this.root = root;
            productsDir = Path.Combine(root, "产品");
        }

        private List<MiniJson.JsonObject> ReadRegistry()
        {
            if (cache != null) return cache;
            try
            {
                var raw = MiniJson.ParseObject(File.ReadAllText(registryFile, Utf8));
                cache = (MiniJson.Arr(raw, "products") ?? new List<object>()).OfType<MiniJson.JsonObject>()
                    .Where(p => Uuid.IsMatch(MiniJson.Str(p, "id") ?? "") && MiniJson.Str(p, "dir") != null).ToList();
            }
            catch { cache = new List<MiniJson.JsonObject>(); }
            return cache;
        }

        private void WriteRegistry(List<MiniJson.JsonObject> list)
        {
            cache = list;
            Directory.CreateDirectory(Path.GetDirectoryName(registryFile));
            var o = new MiniJson.JsonObject();
            o["version"] = 1d;
            o["products"] = list.Cast<object>().ToList();
            FileUtil.AtomicWrite(registryFile, Utf8.GetBytes(MiniJson.Serialize(o)));
        }

        private void Remember(string id, string dir, string name)
        {
            var list = ReadRegistry().Where(p => MiniJson.Str(p, "id") != id).ToList();
            var entry = new MiniJson.JsonObject();
            entry["id"] = id; entry["dir"] = dir; entry["name"] = name; entry["lastOpened"] = Iso.Now();
            list.Insert(0, entry);
            WriteRegistry(list.Take(60).ToList());
        }

        private static MiniJson.JsonObject TryPeek(string dir) { try { return Presets.Peek(dir); } catch { return null; } }

        private List<string[]> ScanProductsDir()
        {
            var found = new List<string[]>(); // id, dir, name
            if (!Directory.Exists(productsDir)) return found;
            DirectoryInfo[] dirs;
            try { dirs = new DirectoryInfo(productsDir).GetDirectories(); } catch { return found; }
            foreach (var d in dirs.OrderBy(d => d.Name, StringComparer.Ordinal))
            {
                var raw = TryPeek(d.FullName);
                if (raw != null) found.Add(new[] { Presets.ProductId(raw), d.FullName, Presets.Name(raw, d.Name) });
            }
            return found;
        }

        private static string ThumbnailFor(string dir, MiniJson.JsonObject raw)
        {
            string rel = MiniJson.Str(MiniJson.Obj(MiniJson.Obj(raw, "project"), "referenceImage"), "file");
            if (rel == null || Path.IsPathRooted(rel) || rel.Split('\\', '/').Contains("..")) return null;
            return ImageFiles.Thumbnail(Path.Combine(dir, rel));
        }

        private static bool SamePath(string a, string b)
        {
            try { return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
            catch { return false; }
        }

        public List<object> List() { return List(true); }

        public List<object> List(bool withThumbnails)
        {
            lock (sync)
            {
                var scanned = ScanProductsDir();
                var registry = ReadRegistry();
                bool changed = false;
                foreach (var item in scanned)
                {
                    var known = registry.FirstOrDefault(p => MiniJson.Str(p, "id") == item[0]);
                    if (known != null && !SamePath(MiniJson.Str(known, "dir"), item[1])) { known["dir"] = item[1]; changed = true; }
                }
                if (changed) WriteRegistry(registry);
                var output = new List<object>();
                var seen = new HashSet<string>();
                foreach (var item in scanned)
                {
                    if (!seen.Add(item[0])) continue;
                    var raw = TryPeek(item[1]);
                    var e = new MiniJson.JsonObject();
                    e["id"] = item[0]; e["name"] = item[2]; e["dir"] = item[1]; e["location"] = "program"; e["status"] = "ok";
                    string thumb = raw != null && withThumbnails ? ThumbnailFor(item[1], raw) : null;
                    if (thumb != null) e["thumbnail"] = thumb;
                    string last = MiniJson.Str(registry.FirstOrDefault(p => MiniJson.Str(p, "id") == item[0]), "lastOpened");
                    if (last != null) e["lastOpened"] = last;
                    output.Add(e);
                }
                foreach (var item in registry)
                {
                    string id = MiniJson.Str(item, "id"), dir = MiniJson.Str(item, "dir");
                    if (!seen.Add(id)) continue;
                    var raw = TryPeek(dir);
                    if (raw != null && Presets.ProductId(raw) != id) raw = null;
                    var e = new MiniJson.JsonObject();
                    e["id"] = id; e["name"] = raw != null ? Presets.Name(raw, MiniJson.Str(item, "name")) : (MiniJson.Str(item, "name") ?? "产品");
                    e["dir"] = dir; e["location"] = "external"; e["status"] = raw != null ? "ok" : "missing";
                    string thumb = raw != null && withThumbnails ? ThumbnailFor(dir, raw) : null;
                    if (thumb != null) e["thumbnail"] = thumb;
                    string last = MiniJson.Str(item, "lastOpened");
                    if (last != null) e["lastOpened"] = last;
                    output.Add(e);
                }
                return output;
            }
        }

        public MiniJson.JsonObject Open(string id)
        {
            if (id == null || !Uuid.IsMatch(id)) throw new UserError("产品编号无效");
            var hit = List(false).OfType<MiniJson.JsonObject>().FirstOrDefault(p => MiniJson.Str(p, "id") == id);
            if (hit == null) throw new UserError("没有找到这个产品");
            string name = MiniJson.Str(hit, "name"), dir = MiniJson.Str(hit, "dir");
            if (MiniJson.Str(hit, "status") != "ok") throw new UserError("产品「" + name + "」不在原来的位置了，请点「重新找」");
            var raw = Presets.Peek(dir);
            string content = Presets.Load(dir);
            if (Presets.ProductId(Presets.Peek(dir)) != id) throw new UserError("产品文件夹里的产品已经换了，请重新打开");
            lock (sync) Remember(id, dir, name);
            var product = new MiniJson.JsonObject();
            product["id"] = id; product["name"] = name; product["dir"] = dir;
            var result = new MiniJson.JsonObject();
            result["format"] = MiniJson.Str(raw, "format");
            result["content"] = content;
            result["product"] = product;
            return result;
        }

        /// <summary>A folder chosen or dropped by the user. A folder holding several products registers all of them.</summary>
        public List<string> Register(string dir)
        {
            var ids = new List<string>();
            lock (sync)
            {
                var raw = TryPeek(dir);
                if (raw != null) { Remember(Presets.ProductId(raw), dir, Presets.Name(raw, Path.GetFileName(dir))); ids.Add(Presets.ProductId(raw)); return ids; }
                DirectoryInfo[] subs;
                try { subs = new DirectoryInfo(dir).GetDirectories(); } catch { return ids; }
                foreach (var sub in subs)
                {
                    var r = TryPeek(sub.FullName);
                    if (r == null) continue;
                    Remember(Presets.ProductId(r), sub.FullName, Presets.Name(r, sub.Name));
                    ids.Add(Presets.ProductId(r));
                }
            }
            return ids;
        }

        /// <summary>Look in the usual places for a moved product (same productId).</summary>
        private string Search(string id, string previousDir)
        {
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            var starts = new List<string> { productsDir, root, Path.GetDirectoryName(root) ?? root,
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Path.Combine(home, "Desktop"), Path.Combine(home, "桌面"),
                Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Path.Combine(home, "Downloads") };
            if (!string.IsNullOrEmpty(previousDir))
            {
                string up = Path.GetDirectoryName(previousDir);
                for (int i = 0; i < 3 && !string.IsNullOrEmpty(up); i++) { starts.Add(up); up = Path.GetDirectoryName(up); }
            }
            var skip = new HashSet<string>(new[] { "node_modules", "程序文件", "AppData", "$Recycle.Bin" }, StringComparer.OrdinalIgnoreCase);
            var queue = new Queue<KeyValuePair<string, int>>();
            var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var s in starts.Where(s => !string.IsNullOrEmpty(s)).Distinct(StringComparer.OrdinalIgnoreCase))
                if (Directory.Exists(s)) queue.Enqueue(new KeyValuePair<string, int>(Path.GetFullPath(s), 0));
            var deadline = DateTime.UtcNow.AddSeconds(4);
            int budget = 3000;
            while (queue.Count > 0 && budget-- > 0 && DateTime.UtcNow < deadline)
            {
                var next = queue.Dequeue();
                if (!visited.Add(next.Key)) continue;
                var raw = TryPeek(next.Key);
                if (raw != null && Presets.ProductId(raw) == id) return next.Key;
                if (next.Value >= 3) continue;
                DirectoryInfo[] subs;
                try { subs = new DirectoryInfo(next.Key).GetDirectories(); } catch { continue; }
                foreach (var sub in subs)
                {
                    if (sub.Name.StartsWith(".") || skip.Contains(sub.Name) || (sub.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                    queue.Enqueue(new KeyValuePair<string, int>(sub.FullName, next.Value + 1));
                }
            }
            return null;
        }

        /// <summary>pickDirectory runs on the UI thread; returns null when the user cancels.</summary>
        public MiniJson.JsonObject Relocate(string id, Func<string, string> pickDirectory)
        {
            MiniJson.JsonObject known;
            lock (sync) known = ReadRegistry().FirstOrDefault(p => MiniJson.Str(p, "id") == id);
            string knownName = MiniJson.Str(known, "name"), knownDir = MiniJson.Str(known, "dir");
            string found = Search(id, knownDir);
            var result = new MiniJson.JsonObject();
            if (found != null)
            {
                lock (sync) Remember(id, found, knownName ?? Path.GetFileName(found));
                result["id"] = id; result["dir"] = found; result["auto"] = true;
                return result;
            }
            string picked = pickDirectory("找一下「" + (knownName ?? "这个产品") + "」现在在哪个文件夹");
            if (picked == null) return null;
            var raw = TryPeek(picked);
            if (raw == null) throw new UserError("这个文件夹里没有「预设.decor.json」，不是产品文件夹");
            string pickedId = Presets.ProductId(raw);
            lock (sync) Remember(pickedId, picked, pickedId == id ? (knownName ?? Presets.Name(raw, Path.GetFileName(picked))) : Presets.Name(raw, Path.GetFileName(picked)));
            result["id"] = pickedId; result["dir"] = picked; result["auto"] = false;
            if (pickedId != id) result["different"] = true;
            return result;
        }

        public void Forget(string id)
        {
            lock (sync) WriteRegistry(ReadRegistry().Where(p => MiniJson.Str(p, "id") != id).ToList());
        }
    }
}
