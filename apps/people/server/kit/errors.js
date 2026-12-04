// Copied from kit/server/errors.js by kit/sync.mjs. Change it there, not here.
// A 400 with a code the frontend can show: throw new BadRequest('name_required').
// The kit's errorHandler (http.js) answers it as { error: code }, with `detail` when there is
// one (a broken backup: which row, backup.js).
export class BadRequest extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
    if (detail) this.detail = String(detail).slice(0, 300);
  }
}
