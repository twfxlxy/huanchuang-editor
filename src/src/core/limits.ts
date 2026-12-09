/** Leave space for metadata below the desktop's 256 MiB project-file limit. */
export const MAX_EMBEDDED_IMAGE_CHARACTERS = 220 * 1024 * 1024;

export function isSafeIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}
