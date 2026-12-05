import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { stammbaumConfig, stammbaumRelatives } from '../utils/stammbaum.js'

// Relatives from Stammbaum for the map's family layer (utils/stammbaum.js).
// → { enabled: false } without the link, else { enabled: true, relatives, pending, notFound }
const router = Router()
router.use(requireAuth)

router.get('/status', (_req, res) => res.json({ enabled: stammbaumConfig().enabled }))

router.get('/', async (_req, res) => {
  if (!stammbaumConfig().enabled) return res.json({ enabled: false })
  try {
    res.set('Cache-Control', 'private, no-store')
    res.json({ enabled: true, ...(await stammbaumRelatives()) })
  } catch (err) {
    console.warn(`Relatives from Stammbaum: ${err.message}`)
    res.status(502).json({ error: 'Stammbaum can’t be reached right now' })
  }
})

export default router
