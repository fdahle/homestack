// A travel photo from this device for a place: made small here (at most 1600 px on the longer
// side, JPEG), then kept on Fernweh's server (POST /api/photos, server/utils/photos.js).
import { apiJson } from '../api.js'

const MAX_SIDE = 1600

export function photoSize(width, height, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

async function shrink(file) {
  // createImageBitmap turns the picture upright by its EXIF orientation, as a camera meant it
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const { width, height } = photoSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height)
  bitmap.close?.()
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/jpeg', 0.85))
}

// → '/api/photos/<file>', for the place's image_url
export async function uploadPhoto(file) {
  const blob = await shrink(file)
  const { url } = await apiJson('/api/photos', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob })
  return url
}
