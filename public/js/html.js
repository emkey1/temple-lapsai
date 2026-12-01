/* HTML OUT OF DATA THAT IS NOT OURS.
 *
 * The UI builds its panels as strings, and a lot of what goes into them was
 * written by somebody else: a model in the Black Library, a save file someone
 * handed you, a name typed at the character sheet. esc() is the one door all of
 * it goes through. It escapes quotes as well as angle brackets, because most of
 * the places it is used are attribute values — data-open="…", title="…" — and
 * an escaper that leaves `"` alone lets a crafted id step out of its attribute
 * and write its own onmouseover.
 */

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(t) {
  return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ENTITY[c]);
}

/* A number from a save, printed as a number. A save is a JSON file a stranger
 * can write, and "level": "<img onerror=…>" is valid JSON. */
export function num(v, dflt = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}
