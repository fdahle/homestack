// The login check for Fernweh's routes: the design kit's (server/accounts.js). Signed in with a
// session cookie, or behind the homestack login (Authelia: AUTH_PROXY_SECRET) with the user nginx
// passes on. Answers 401 (signed out) or 403 (behind Authelia, not let in) as { error: 'not_logged_in' }.
import { auth } from '../accounts.js'

export const proxySecret = () => process.env.AUTH_PROXY_SECRET || ''
export const requireAuth = auth.requireLogin
