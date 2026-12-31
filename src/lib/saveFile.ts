import { Capacitor, registerPlugin } from '@capacitor/core';

// An Android WebView drops blob downloads without a word, so the APK ships a
// small native plugin (android/.../FilesPlugin.java) that asks where to save.
const AzizFiles = registerPlugin<{
  save(options: { name: string; mime: string; data: string }): Promise<{ saved: boolean }>;
}>('AzizFiles');

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Hands `blob` to the user as a file: a download in browsers, a save dialog on
 * Android. False when the user closed that dialog without saving.
 */
export async function saveFile(name: string, blob: Blob): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    return (await AzizFiles.save({ name, mime: blob.type, data: await toBase64(blob) })).saved;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return true;
}
