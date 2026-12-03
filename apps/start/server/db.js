import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createUserStore } from './kit/users.js';

// Start keeps little of its own: the accounts (the kit's users and settings tables), so the
// login works like in every other app, and your layouts, areas and schedule (prefs.js, in the
// settings table). What it shows comes from the other apps.
export const DATA_DIR = process.env.DATA_DIR || './data';
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'start.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export const users = createUserStore(db);
