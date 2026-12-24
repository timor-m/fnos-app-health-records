// Only the confirmation preview is resized. Never replace the upload original.
self.onmessage = async ({ data }: MessageEvent<File>) => {
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(data);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return self.postMessage(null);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    self.postMessage(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }));
  } catch {
    self.postMessage(null);
  } finally {
    bitmap?.close();
  }
};
export {};
