import { DatabaseSync } from 'node:sqlite'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initializeDatabase } from './schema.js'

// Named after the app's earlier name (Mapper): existing installs keep their database where it is.
// DATA_DIR as in every homestack app; MAPPER_DB_PATH (the whole file) still wins.
const dataDir = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data')
const filename = process.env.MAPPER_DB_PATH || join(dataDir, 'mapper.db')
let db
try {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true })
    // SQLite also creates -wal/-shm files next to the database, so the directory itself must be writable.
    accessSync(dirname(filename), constants.W_OK)
  }
  db = new DatabaseSync(filename)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000')
} catch (err) {
  const uid = process.getuid?.()
  console.error(`Cannot open the database ${filename}: ${err.message}
The directory ${dirname(filename)} must be writable by the user running the app${uid == null ? '' : ` (uid ${uid})`}.
With Docker Compose, run this next to docker-compose.yml and start again:  sudo chown -R 1000:1000 data`)
  process.exit(1)
}
initializeDatabase(db)
export default db
