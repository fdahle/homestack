import express, { Router } from 'express'
import { resolve } from 'node:path'
import { requireAuth } from '../middleware/auth.js'
import { MAX_PHOTO_BYTES, photoDir, savePhoto, validPhotoFile } from '../utils/photos.js'

// Travel photos on this server (utils/photos.js): POST the picture (image/jpeg, png or webp, made
// small in the browser) → { url: '/api/photos/<file>' } for the place's image_url; GET shows it.
const router = Router()
router.use(requireAuth)

router.post('/', express.raw({ type: 'image/*', limit: MAX_PHOTO_BYTES }), (req, res) => {
  res.status(201).json({ url: savePhoto(req.body) })
})

router.get('/:file', (req, res) => {
  if (!validPhotoFile(req.params.file)) return res.status(404).json({ error: 'Not found' })
  // The name is new for every picture, so the browser may keep it; nobody else may (behind the login)
  res.set('Cache-Control', 'private, max-age=31536000, immutable')
  res.sendFile(resolve(photoDir(), req.params.file), (err) => { if (err && !res.headersSent) res.status(404).json({ error: 'Not found' }) })
})

export default router
