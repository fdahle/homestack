// The photos (of people and of events) as files in DATA_DIR/photos: their type, and their names.
// Photos are made small in the browser; here only the type is checked.

export function imageType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// A name the app gives a photo: "12-AbC_d9.jpg" (a person's) or "e34-AbC_d9.jpg" (an event's).
// Nothing else is written from a backup, so no path can point outside the folder.
export const isPhotoName = (name) => typeof name === 'string' && /^e?\d+-[\w-]{1,32}\.(jpg|png|webp)$/.test(name);
