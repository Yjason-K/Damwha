// Strict ISO-8601 validation shared by manual (no class-validator) request
// validation. Bare Date.parse is too permissive ('July 3 2026', '2026/07/03'
// pass), which lets non-ISO strings reach $::timestamptz casts and 500. Match a
// date or date-time (optional time / seconds / fraction / timezone) AND require
// Date.parse to accept it (catches impossible times like 25:00).
//
// Date.parse also accepts what Postgres refuses (22008, issue 116): days past the
// month's end ('2026-02-31' rolls over), year 0 and offsets beyond ±15:59. The
// calendar and offset checks below close those gaps. The instant itself must also
// stay inside UTC years 0001–9999: stored values come back out as cursors through
// toISOString(), which writes year 0 or '+010000' past those ends — and Postgres
// refuses both, so a value just inside the input rules could break pagination.
// Fractions stop at 6 digits (Postgres keeps microseconds): with more, Postgres
// rounds while Date.parse truncates, so '…59.9999995Z' would pass here and be
// stored in year 10000. Within 6 digits Postgres stores the value as given.
const ISO_8601_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:[Zz]|[+-](\d{2}):?(\d{2}))?)?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_INSTANT = Date.parse('0001-01-01T00:00:00Z');
const MAX_INSTANT = Date.parse('9999-12-31T23:59:59.999Z');

function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}

export function isIso8601(v: string): boolean {
  const m = ISO_8601_RE.exec(v);
  if (!m || !isCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
  if (m[4] !== undefined && (Number(m[4]) > 15 || Number(m[5]) > 59)) return false;
  const t = Date.parse(v);
  return !Number.isNaN(t) && t >= MIN_INSTANT && t <= MAX_INSTANT;
}

/** Bare `YYYY-MM-DD` that exists on the calendar and that Postgres `date` accepts (year ≥ 1). */
export function isIsoDate(v: string): boolean {
  const m = ISO_DATE_RE.exec(v);
  return m !== null && isCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
}
