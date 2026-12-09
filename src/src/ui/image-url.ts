/**
 * 1.0.1: panels used to inline every original image as a data URL on each refresh
 * (about 30 MB of HTML per edit with a 22-image product preset, ~230 ms per arrow-key nudge).
 * Panels now reference one cached blob URL per image; the project data itself is unchanged.
 */
const urls = new Map<string, string>();
export function imageUrl(dataUrl: string | undefined): string {
  if (!dataUrl) return '';
  let url = urls.get(dataUrl);
  if (!url) {
    try {
      const comma = dataUrl.indexOf(','), header = dataUrl.slice(5, comma), binary = atob(dataUrl.slice(comma + 1));
      if (!header.endsWith(';base64')) return dataUrl;
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type: header.split(';')[0] }));
    } catch { return dataUrl; }
    urls.set(dataUrl, url);
  }
  return url;
}
