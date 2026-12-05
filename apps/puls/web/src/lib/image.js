// Scales a picked photo down on a canvas so uploads stay small and fast on mobile.
// → { data: base64WithoutPrefix, mediaType: 'image/jpeg' }
export async function readPhoto(file, { max = 1280, quality = 0.82 } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('bad_image'));
      el.src = url;
    });
    const ratio = Math.min(1, max / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const [, data] = dataUrl.split(',');
    return { data, mediaType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
