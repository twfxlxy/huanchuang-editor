using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;

namespace HuanChuang
{
    public static class ImageFiles
    {
        public const int MaxImageCount = 300;
        public const long MaxImageBytes = 40L * 1024 * 1024;
        public const long MaxImportBytes = 160L * 1024 * 1024;

        public static string MimeFor(string file)
        {
            string ext = Path.GetExtension(file).ToLowerInvariant();
            if (ext == ".png") return "image/png";
            if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
            return null;
        }

        /// <summary>Reads width/height from the PNG IHDR or JPEG SOF header. Null when the bytes are not a readable PNG/JPEG.</summary>
        public static int[] Size(byte[] b)
        {
            if (b == null || b.Length < 24) return null;
            if (b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47 && b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A)
            {
                int w = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
                int h = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
                return w > 0 && h > 0 ? new[] { w, h } : null;
            }
            if (b[0] == 0xFF && b[1] == 0xD8)
            {
                int i = 2;
                while (i + 9 < b.Length)
                {
                    if (b[i] != 0xFF) { i++; continue; }
                    int marker = b[i + 1];
                    if (marker == 0xFF) { i++; continue; }
                    if (marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
                    int len = (b[i + 2] << 8) | b[i + 3];
                    if (marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC)
                    {
                        int h = (b[i + 5] << 8) | b[i + 6];
                        int w = (b[i + 7] << 8) | b[i + 8];
                        return w > 0 && h > 0 ? new[] { w, h } : null;
                    }
                    if (len < 2) return null;
                    i += 2 + len;
                }
            }
            return null;
        }

        public static string DataUrl(string mime, byte[] bytes) { return "data:" + mime + ";base64," + Convert.ToBase64String(bytes); }

        /// <summary>A small preview (max 420 px wide) for the products page.</summary>
        public static string Thumbnail(string file)
        {
            try
            {
                byte[] bytes = File.ReadAllBytes(file);
                using (var ms = new MemoryStream(bytes))
                using (var img = Image.FromStream(ms, false, false))
                {
                    int w = Math.Min(img.Width, 420), h = Math.Max(1, (int)Math.Round(img.Height * (w / (double)img.Width)));
                    using (var bmp = new Bitmap(w, h))
                    {
                        using (var g = Graphics.FromImage(bmp))
                        {
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                            g.DrawImage(img, 0, 0, w, h);
                        }
                        using (var outMs = new MemoryStream())
                        {
                            bmp.Save(outMs, ImageFormat.Png);
                            return DataUrl("image/png", outMs.ToArray());
                        }
                    }
                }
            }
            catch { return null; }
        }

        public sealed class Collected
        {
            public List<KeyValuePair<string, string>> Files = new List<KeyValuePair<string, string>>(); // fullPath → relativePath
            public List<string> Directories = new List<string>();
            public List<string> Failures = new List<string>();
            public string SingleDirectory;
        }

        private static bool IsLink(FileSystemInfo info) { return (info.Attributes & FileAttributes.ReparsePoint) != 0; }

        /// <summary>Port of image-inputs.cjs collectImageInputs: walks chosen/dropped folders, never follows links.</summary>
        public static Collected Collect(IList<string> inputs, bool includeRootName)
        {
            if (inputs == null || inputs.Count > 300 || inputs.Any(v => string.IsNullOrEmpty(v) || !Path.IsPathRooted(v)))
                throw new UserError("导入内容无效，请选择或拖入图片和文件夹。");
            var result = new Collected();
            var seenFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var roots = new List<string>();
            foreach (var input in inputs) { string full = Path.GetFullPath(input); if (!roots.Contains(full, StringComparer.OrdinalIgnoreCase)) roots.Add(full); }
            bool limitReached = false;
            var naturalZh = StringComparer.Create(new CultureInfo("zh-CN"), false);

            Action<string, string> add = (filePath, relativePath) =>
            {
                if (seenFiles.Contains(filePath) || limitReached) return;
                if (result.Files.Count >= MaxImageCount)
                {
                    limitReached = true;
                    result.Failures.Add("一次最多读取 " + MaxImageCount + " 张图片，剩余内容未读取，请分批导入。");
                    return;
                }
                seenFiles.Add(filePath);
                result.Files.Add(new KeyValuePair<string, string>(filePath, relativePath));
            };
            Action<string, string> walk = null;
            walk = (directory, prefix) =>
            {
                if (visited.Contains(directory) || limitReached) return;
                visited.Add(directory);
                FileSystemInfo[] entries;
                try { entries = new DirectoryInfo(directory).GetFileSystemInfos(); }
                catch { result.Failures.Add((string.IsNullOrEmpty(prefix) ? Path.GetFileName(directory) : prefix) + "：文件夹无法读取，已跳过。"); return; }
                Array.Sort(entries, (a, b) => NaturalCompare(a.Name, b.Name, naturalZh));
                foreach (var entry in entries)
                {
                    if (limitReached) break;
                    if (IsLink(entry)) continue; // includes junctions: never follow a link out of the chosen roots
                    string rel = string.IsNullOrEmpty(prefix) ? entry.Name : prefix + "/" + entry.Name;
                    if (entry is DirectoryInfo) walk(entry.FullName, rel);
                    else if (MimeFor(entry.Name) != null) add(entry.FullName, rel);
                }
            };
            foreach (var input in roots)
            {
                if (limitReached) break;
                try
                {
                    if (Directory.Exists(input))
                    {
                        var di = new DirectoryInfo(input);
                        if (IsLink(di)) { result.Failures.Add(di.Name + "：不读取快捷链接。"); continue; }
                        result.Directories.Add(input);
                        walk(input, includeRootName ? di.Name : "");
                    }
                    else if (File.Exists(input))
                    {
                        var fi = new FileInfo(input);
                        if (IsLink(fi)) { result.Failures.Add(fi.Name + "：不读取快捷链接。"); continue; }
                        if (MimeFor(input) != null) add(input, fi.Name);
                    }
                    else result.Failures.Add(Path.GetFileName(input) + "：找不到这个文件或文件夹。");
                }
                catch (Exception error) { result.Failures.Add(Path.GetFileName(input) + "：" + error.Message); }
            }
            if (roots.Count == 1 && result.Directories.Count == 1) result.SingleDirectory = result.Directories[0];
            return result;
        }

        /// <summary>Numbers inside names compare by value ("2" before "10"), like localeCompare(..., {numeric:true}).</summary>
        private static int NaturalCompare(string a, string b, StringComparer text)
        {
            int i = 0, j = 0;
            while (i < a.Length && j < b.Length)
            {
                if (char.IsDigit(a[i]) && char.IsDigit(b[j]))
                {
                    int si = i, sj = j;
                    while (i < a.Length && char.IsDigit(a[i])) i++;
                    while (j < b.Length && char.IsDigit(b[j])) j++;
                    string na = a.Substring(si, i - si).TrimStart('0'), nb = b.Substring(sj, j - sj).TrimStart('0');
                    if (na.Length != nb.Length) return na.Length.CompareTo(nb.Length);
                    int c = string.CompareOrdinal(na, nb);
                    if (c != 0) return c;
                }
                else
                {
                    int si = i, sj = j;
                    while (i < a.Length && !char.IsDigit(a[i])) i++;
                    while (j < b.Length && !char.IsDigit(b[j])) j++;
                    int c = text.Compare(a.Substring(si, i - si), b.Substring(sj, j - sj));
                    if (c != 0) return c;
                }
            }
            return (a.Length - i).CompareTo(b.Length - j);
        }

        public sealed class ReadResult
        {
            public List<object> Images = new List<object>();
            public List<string> Failures = new List<string>();
        }

        /// <summary>Port of main.cjs readImages (without the dialog — the caller shows failures on the UI thread).</summary>
        public static ReadResult Read(IList<string> filePaths, IDictionary<string, string> relativePaths, IEnumerable<string> initialFailures, bool includeSourcePath)
        {
            if (filePaths.Count > MaxImageCount) throw new UserError("一次最多导入 " + MaxImageCount + " 张图片，请缩小文件夹范围。");
            var result = new ReadResult();
            if (initialFailures != null) result.Failures.AddRange(initialFailures);
            long total = 0;
            foreach (var filePath in filePaths)
            {
                string mime = MimeFor(filePath);
                if (mime == null) continue;
                string name = Path.GetFileName(filePath);
                try
                {
                    var info = new FileInfo(filePath);
                    if (info.Length > MaxImageBytes) throw new UserError(name + " 超过单张 40 MB 的导入上限。");
                    if (total + info.Length > MaxImportBytes) throw new UserError("本批原图合计超过 160 MB，请分批导入。");
                    byte[] bytes = File.ReadAllBytes(filePath);
                    int[] size = Size(bytes);
                    if (size == null) throw new UserError(name + " 无法解码，请检查是否为有效的 PNG/JPG 图片。");
                    var image = new MiniJson.JsonObject();
                    image["id"] = Guid.NewGuid().ToString("D");
                    image["name"] = name;
                    string rel;
                    image["relativePath"] = relativePaths != null && relativePaths.TryGetValue(filePath, out rel) ? rel : name;
                    image["mime"] = mime;
                    image["dataUrl"] = DataUrl(mime, bytes);
                    image["pixelWidth"] = (double)size[0];
                    image["pixelHeight"] = (double)size[1];
                    if (includeSourcePath) image["sourcePath"] = filePath;
                    result.Images.Add(image);
                    total += info.Length;
                }
                catch (Exception error) { result.Failures.Add(name + "：" + error.Message); }
            }
            return result;
        }
    }
}
