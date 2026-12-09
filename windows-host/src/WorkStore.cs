using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace HuanChuang
{
    /// <summary>Port of electron/work-store.cjs — same folder layout and file format, so works saved by the
    /// Electron versions open unchanged. Metadata points to an immutable content revision.</summary>
    public sealed class WorkStore
    {
        private const long MaxContent = 256L * 1024 * 1024;
        private static readonly Regex IdPattern = new Regex("^[a-zA-Z0-9_-]{1,80}$");
        private static readonly Regex ContentFile = new Regex("^content-[a-f0-9-]+\\.json$");
        private static readonly Regex Thumb = new Regex("^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$");
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private readonly string directory;
        private readonly SemaphoreSlim gate = new SemaphoreSlim(1, 1);

        public WorkStore(string directory) { this.directory = directory; }

        private static string CheckId(string id)
        {
            if (id == null || !IdPattern.IsMatch(id)) throw new UserError("作品编号无效。");
            return id;
        }
        private string EntryDir(string id) { return Path.Combine(directory, CheckId(id)); }

        private async Task<T> Serial<T>(Func<T> fn)
        {
            await gate.WaitAsync().ConfigureAwait(false);
            try { return await Task.Run(fn).ConfigureAwait(false); }
            finally { gate.Release(); }
        }

        /// <summary>Waits until queued writes are done.</summary>
        public async Task Flush() { await gate.WaitAsync().ConfigureAwait(false); gate.Release(); }

        private MiniJson.JsonObject Metadata(string id)
        {
            CheckId(id);
            string file = Path.Combine(EntryDir(id), "meta.json");
            if (!File.Exists(file)) return null;
            try { return MiniJson.ParseObject(File.ReadAllText(file, Utf8)); }
            catch (Exception) { throw new UserError("作品 " + id + " 的索引无法读取，请保留本地数据并使用导出的方案备份。"); }
        }

        private static MiniJson.JsonObject Clean(MiniJson.JsonObject meta)
        {
            var copy = new MiniJson.JsonObject();
            foreach (var kv in meta) if (kv.Key != "contentFile") copy[kv.Key] = kv.Value;
            return copy;
        }

        public Task<object> List(bool includeDeleted)
        {
            return Serial<object>(() =>
            {
                Directory.CreateDirectory(directory);
                var result = new List<MiniJson.JsonObject>();
                foreach (var dir in new DirectoryInfo(directory).GetDirectories())
                {
                    if ((dir.Attributes & FileAttributes.ReparsePoint) != 0 || !IdPattern.IsMatch(dir.Name)) continue;
                    var item = Metadata(dir.Name);
                    if (item != null && (MiniJson.Str(item, "deletedAt") == null || includeDeleted)) result.Add(Clean(item));
                }
                return result.OrderByDescending(m => MiniJson.Str(m, "updatedAt") ?? "", StringComparer.Ordinal).Cast<object>().ToList();
            });
        }

        public Task<object> Read(string id)
        {
            return Serial<object>(() =>
            {
                var meta = Metadata(id);
                if (meta == null) return null;
                string contentFile = MiniJson.Str(meta, "contentFile");
                if (contentFile == null || !ContentFile.IsMatch(contentFile)) throw new UserError("作品数据索引无效。");
                var info = new FileInfo(Path.Combine(EntryDir(id), contentFile));
                if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length > MaxContent) throw new UserError("作品文件无效或过大。");
                var record = Clean(meta);
                record["content"] = File.ReadAllText(info.FullName, Utf8);
                return record;
            });
        }

        private static void Validate(MiniJson.JsonObject input)
        {
            if (input == null) throw new UserError("作品编号无效。");
            CheckId(MiniJson.Str(input, "id"));
            var rev = MiniJson.Num(input, "expectedRevision");
            if (rev == null || rev < 0 || rev != Math.Floor(rev.Value) || rev > 9007199254740991d) throw new UserError("作品版本无效。");
            var name = MiniJson.Str(input, "name");
            if (name == null || name.Trim().Length == 0 || name.Length > 120) throw new UserError("作品名称需为 1–120 字。");
            var content = MiniJson.Str(input, "content");
            if (content == null || Utf8.GetByteCount(content) > MaxContent) throw new UserError("作品超过 256 MB，请导出备份并拆分作品。");
            var trimmed = content.Trim();
            if (trimmed.Length < 2 || trimmed[0] != '{' || trimmed[trimmed.Length - 1] != '}') throw new UserError("作品内容不是有效 JSON。");
            var thumb = MiniJson.Str(input, "thumbnailDataUrl");
            if (thumb == null || thumb.Length > 2 * 1024 * 1024 || !Thumb.IsMatch(thumb)) throw new UserError("作品缩略图无效。");
            foreach (var key in new[] { "widthMm", "heightMm" })
            {
                var v = MiniJson.Num(input, key);
                if (v == null || double.IsNaN(v.Value) || double.IsInfinity(v.Value) || v <= 0) throw new UserError("作品尺寸无效。");
            }
            var count = MiniJson.Num(input, "placementCount");
            if (count == null || count < 0 || count != Math.Floor(count.Value)) throw new UserError("作品素材数量无效。");
        }

        public Task<object> Write(MiniJson.JsonObject input)
        {
            return Serial<object>(() =>
            {
                Validate(input);
                string id = MiniJson.Str(input, "id");
                var previous = Metadata(id);
                double previousRevision = previous != null ? (MiniJson.Num(previous, "revision") ?? 0) : 0;
                if (previousRevision != MiniJson.Num(input, "expectedRevision").Value)
                    throw new UserError("这份作品已被另一窗口更新。请保留当前编辑，另存为新作品后再打开最新版本。");
                if (previous != null && MiniJson.Str(previous, "deletedAt") != null)
                    throw new UserError("这份作品已在回收站，请先恢复或另存为新作品。");
                string dir = EntryDir(id);
                Directory.CreateDirectory(dir);
                string contentFile = "content-" + Guid.NewGuid().ToString("D") + ".json";
                string now = Iso.Now();
                var meta = new MiniJson.JsonObject();
                meta["id"] = id;
                meta["name"] = MiniJson.Str(input, "name").Trim();
                meta["createdAt"] = (previous != null ? MiniJson.Str(previous, "createdAt") : null) ?? now;
                meta["updatedAt"] = now;
                meta["thumbnailDataUrl"] = MiniJson.Str(input, "thumbnailDataUrl");
                meta["widthMm"] = MiniJson.Num(input, "widthMm").Value;
                meta["heightMm"] = MiniJson.Num(input, "heightMm").Value;
                meta["placementCount"] = MiniJson.Num(input, "placementCount").Value;
                meta["revision"] = previousRevision + 1;
                meta["contentFile"] = contentFile;
                FileUtil.AtomicWrite(Path.Combine(dir, contentFile), Utf8.GetBytes(MiniJson.Str(input, "content")));
                try { FileUtil.AtomicWrite(Path.Combine(dir, "meta.json"), Utf8.GetBytes(MiniJson.Serialize(meta))); }
                catch { FileUtil.TryDelete(Path.Combine(dir, contentFile)); throw; }
                string oldContent = previous != null ? MiniJson.Str(previous, "contentFile") : null;
                if (oldContent != null && ContentFile.IsMatch(oldContent)) FileUtil.TryDelete(Path.Combine(dir, oldContent));
                return Clean(meta);
            });
        }

        public Task<object> Trash(string id)
        {
            return Serial<object>(() =>
            {
                var meta = Metadata(id);
                if (meta == null) throw new UserError("作品不存在。");
                if (MiniJson.Str(meta, "deletedAt") != null) return null;
                meta["deletedAt"] = Iso.Now();
                meta["revision"] = (MiniJson.Num(meta, "revision") ?? 0) + 1;
                FileUtil.AtomicWrite(Path.Combine(EntryDir(id), "meta.json"), Utf8.GetBytes(MiniJson.Serialize(meta)));
                return null;
            });
        }

        public Task<object> Restore(string id)
        {
            return Serial<object>(() =>
            {
                var meta = Metadata(id);
                if (meta == null) throw new UserError("作品不存在。");
                meta.Remove("deletedAt");
                meta["updatedAt"] = Iso.Now();
                meta["revision"] = (MiniJson.Num(meta, "revision") ?? 0) + 1;
                FileUtil.AtomicWrite(Path.Combine(EntryDir(id), "meta.json"), Utf8.GetBytes(MiniJson.Serialize(meta)));
                return null;
            });
        }

        public Task<object> MigrationDone()
        {
            return Task.Run<object>(() =>
            {
                string file = Path.Combine(directory, "legacy-migration.json");
                if (!File.Exists(file)) return false;
                return MiniJson.Bool(MiniJson.ParseObject(File.ReadAllText(file, Utf8)), "done");
            });
        }

        public Task<object> MarkMigrationDone()
        {
            return Serial<object>(() =>
            {
                Directory.CreateDirectory(directory);
                var o = new MiniJson.JsonObject();
                o["done"] = true;
                o["at"] = Iso.Now();
                FileUtil.AtomicWrite(Path.Combine(directory, "legacy-migration.json"), Utf8.GetBytes(MiniJson.Serialize(o)));
                return null;
            });
        }
    }

    /// <summary>Message meant for the teacher (shown as-is in the page).</summary>
    public sealed class UserError : Exception { public UserError(string message) : base(message) { } }

    public static class Iso
    {
        /// <summary>Same shape as JavaScript's Date.toISOString(): 2026-11-21T10:33:48.870Z</summary>
        public static string Now() { return DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture); }
    }

    public static class FileUtil
    {
        public static void AtomicWrite(string target, byte[] bytes)
        {
            string temporary = target + "." + Guid.NewGuid().ToString("D") + ".tmp";
            try
            {
                using (var fs = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    fs.Write(bytes, 0, bytes.Length);
                    fs.Flush(true);
                }
                if (File.Exists(target)) File.Replace(temporary, target, null, true);
                else File.Move(temporary, target);
            }
            finally { TryDelete(temporary); }
        }
        public static void TryDelete(string file) { try { if (File.Exists(file)) File.Delete(file); } catch { } }
        public static bool IsLinkOrMissing(string path)
        {
            try { var a = File.GetAttributes(path); return (a & FileAttributes.ReparsePoint) != 0; }
            catch { return true; }
        }
    }
}
