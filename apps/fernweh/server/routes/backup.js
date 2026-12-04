import { validateBackup, exportBackup, restoreBackup } from '../utils/backup.js'
import express, { Router } from 'express'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import db from '../db.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'private, no-store') // all your places: no copy in any cache
  res.json(exportBackup(db))
})

// Consistent snapshot of the whole SQLite database (account and share links included),
// safe to take while the app is running.
router.get('/database', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store') // the whole database: no copy in any cache
  const file = join(tmpdir(), `fernweh-snapshot-${randomBytes(8).toString('hex')}.db`)
  try {
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
  } catch (err) {
    rm(file, { force: true }).catch(() => {})
    return next(err)
  }
  res.download(file, `fernweh-${new Date().toISOString().slice(0, 10)}.db`, () => rm(file, { force: true }).catch(() => {}))
})

// Parsed only here, after authentication, so anonymous requests cannot make the server parse 100 MB.
router.post('/restore', express.json({ limit: '100mb' }), (req, res) => {
  validateBackup(req.body)
  try {
    res.json(restoreBackup(db, req.body, { validated: true }))
  } catch (err) {
    console.error('Restore failed:', err)
    res.status(500).json({ error: 'Restore failed' })
  }
})

export default router
