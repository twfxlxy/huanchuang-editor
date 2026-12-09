using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace HuanChuang
{
    /// <summary>Small JSON reader/writer (no NuGet needed on .NET Framework 4.8).
    /// Objects → Dictionary&lt;string, object&gt; (insertion order kept), arrays → List&lt;object&gt;,
    /// numbers → double, plus string / bool / null.</summary>
    public static class MiniJson
    {
        public sealed class JsonObject : Dictionary<string, object>
        {
            // Dictionary keeps insertion order as long as nothing is removed; Remove + re-add is fine for our use.
            public JsonObject() : base(StringComparer.Ordinal) { }
        }

        public static object Parse(string text)
        {
            if (text == null) throw new FormatException("JSON 为空");
            var p = new Parser(text);
            p.SkipWs();
            var value = p.ReadValue();
            p.SkipWs();
            if (p.Pos != text.Length) throw new FormatException("JSON 末尾有多余内容");
            return value;
        }

        public static JsonObject ParseObject(string text)
        {
            var o = Parse(text) as JsonObject;
            if (o == null) throw new FormatException("JSON 不是对象");
            return o;
        }

        private sealed class Parser
        {
            private readonly string s;
            public int Pos;
            public Parser(string text) { s = text; }

            public void SkipWs()
            {
                while (Pos < s.Length)
                {
                    char c = s[Pos];
                    if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '﻿') Pos++; else break;
                }
            }

            private Exception Error(string what) { return new FormatException(what + "（位置 " + Pos + "）"); }

            public object ReadValue()
            {
                if (Pos >= s.Length) throw Error("JSON 意外结束");
                char c = s[Pos];
                switch (c)
                {
                    case '{': return ReadObject();
                    case '[': return ReadArray();
                    case '"': return ReadString();
                    case 't': Expect("true"); return true;
                    case 'f': Expect("false"); return false;
                    case 'n': Expect("null"); return null;
                    default:
                        if (c == '-' || (c >= '0' && c <= '9')) return ReadNumber();
                        throw Error("JSON 格式错误");
                }
            }

            private void Expect(string word)
            {
                if (string.CompareOrdinal(s, Pos, word, 0, word.Length) != 0) throw Error("JSON 格式错误");
                Pos += word.Length;
            }

            private JsonObject ReadObject()
            {
                var o = new JsonObject();
                Pos++; SkipWs();
                if (Pos < s.Length && s[Pos] == '}') { Pos++; return o; }
                while (true)
                {
                    SkipWs();
                    if (Pos >= s.Length || s[Pos] != '"') throw Error("JSON 对象键应为字符串");
                    string key = ReadString();
                    SkipWs();
                    if (Pos >= s.Length || s[Pos] != ':') throw Error("JSON 缺少冒号");
                    Pos++; SkipWs();
                    o[key] = ReadValue();
                    SkipWs();
                    if (Pos >= s.Length) throw Error("JSON 意外结束");
                    if (s[Pos] == ',') { Pos++; continue; }
                    if (s[Pos] == '}') { Pos++; return o; }
                    throw Error("JSON 对象格式错误");
                }
            }

            private List<object> ReadArray()
            {
                var list = new List<object>();
                Pos++; SkipWs();
                if (Pos < s.Length && s[Pos] == ']') { Pos++; return list; }
                while (true)
                {
                    SkipWs();
                    list.Add(ReadValue());
                    SkipWs();
                    if (Pos >= s.Length) throw Error("JSON 意外结束");
                    if (s[Pos] == ',') { Pos++; continue; }
                    if (s[Pos] == ']') { Pos++; return list; }
                    throw Error("JSON 数组格式错误");
                }
            }

            private string ReadString()
            {
                Pos++; // opening quote
                int start = Pos;
                // Fast path: no escapes (true for base64 data URLs, which dominate our payloads).
                while (Pos < s.Length)
                {
                    char c = s[Pos];
                    if (c == '"') { string plain = s.Substring(start, Pos - start); Pos++; return plain; }
                    if (c == '\\') break;
                    Pos++;
                }
                var sb = new StringBuilder(s, start, Pos - start, Math.Max(16, Pos - start + 16));
                while (Pos < s.Length)
                {
                    char c = s[Pos++];
                    if (c == '"') return sb.ToString();
                    if (c != '\\') { sb.Append(c); continue; }
                    if (Pos >= s.Length) break;
                    char e = s[Pos++];
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (Pos + 4 > s.Length) throw Error("JSON 转义错误");
                            sb.Append((char)int.Parse(s.Substring(Pos, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                            Pos += 4; break;
                        default: throw Error("JSON 转义错误");
                    }
                }
                throw Error("JSON 字符串没有结束");
            }

            private double ReadNumber()
            {
                int start = Pos;
                if (s[Pos] == '-') Pos++;
                while (Pos < s.Length)
                {
                    char c = s[Pos];
                    if ((c >= '0' && c <= '9') || c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') Pos++; else break;
                }
                double value;
                if (!double.TryParse(s.Substring(start, Pos - start), NumberStyles.Float, CultureInfo.InvariantCulture, out value)) throw Error("JSON 数字错误");
                return value;
            }
        }

        public static string Serialize(object value)
        {
            var sb = new StringBuilder();
            Write(sb, value);
            return sb.ToString();
        }

        public static void Write(StringBuilder sb, object value)
        {
            if (value == null) { sb.Append("null"); return; }
            var str = value as string;
            if (str != null) { WriteString(sb, str); return; }
            if (value is bool) { sb.Append((bool)value ? "true" : "false"); return; }
            if (value is double) { WriteNumber(sb, (double)value); return; }
            if (value is float) { WriteNumber(sb, (float)value); return; }
            if (value is int || value is long || value is uint || value is short || value is byte)
            { sb.Append(Convert.ToInt64(value, CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture)); return; }
            var dict = value as IDictionary<string, object>;
            if (dict != null)
            {
                sb.Append('{');
                bool first = true;
                foreach (var kv in dict)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, kv.Key);
                    sb.Append(':');
                    Write(sb, kv.Value);
                }
                sb.Append('}');
                return;
            }
            var list = value as System.Collections.IEnumerable;
            if (list != null)
            {
                sb.Append('[');
                bool first = true;
                foreach (var item in list)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    Write(sb, item);
                }
                sb.Append(']');
                return;
            }
            throw new InvalidOperationException("无法写成 JSON 的类型：" + value.GetType().Name);
        }

        private static void WriteNumber(StringBuilder sb, double d)
        {
            if (double.IsNaN(d) || double.IsInfinity(d)) { sb.Append("null"); return; }
            if (d == Math.Floor(d) && Math.Abs(d) < 9007199254740992d) { sb.Append(((long)d).ToString(CultureInfo.InvariantCulture)); return; }
            sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
        }

        private static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            int runStart = 0;
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                string esc = null;
                switch (c)
                {
                    case '"': esc = "\\\""; break;
                    case '\\': esc = "\\\\"; break;
                    case '\n': esc = "\\n"; break;
                    case '\r': esc = "\\r"; break;
                    case '\t': esc = "\\t"; break;
                    case '\b': esc = "\\b"; break;
                    case '\f': esc = "\\f"; break;
                    case '\u2028': esc = "\\u2028"; break;
                    case '\u2029': esc = "\\u2029"; break;
                    default:
                        if (c < ' ') esc = "\\u" + ((int)c).ToString("x4", CultureInfo.InvariantCulture);
                        break;
                }
                if (esc == null) continue;
                if (i > runStart) sb.Append(s, runStart, i - runStart);
                sb.Append(esc);
                runStart = i + 1;
            }
            if (runStart < s.Length) sb.Append(s, runStart, s.Length - runStart);
            sb.Append('"');
        }

        // ---- small typed accessors -------------------------------------------------
        public static string Str(IDictionary<string, object> o, string key)
        {
            object v;
            return o != null && o.TryGetValue(key, out v) ? v as string : null;
        }
        public static double? Num(IDictionary<string, object> o, string key)
        {
            object v;
            if (o != null && o.TryGetValue(key, out v) && v is double) return (double)v;
            return null;
        }
        public static bool Bool(IDictionary<string, object> o, string key)
        {
            object v;
            return o != null && o.TryGetValue(key, out v) && v is bool && (bool)v;
        }
        public static JsonObject Obj(IDictionary<string, object> o, string key)
        {
            object v;
            return o != null && o.TryGetValue(key, out v) ? v as JsonObject : null;
        }
        public static List<object> Arr(IDictionary<string, object> o, string key)
        {
            object v;
            return o != null && o.TryGetValue(key, out v) ? v as List<object> : null;
        }
    }
}
