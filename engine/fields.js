// Small helpers shared by every pipeline step.
//
// Every extracted field has the shape { value, source }:
//   value  – the parsed value, or null if the extractor wasn't sure
//   source – the exact quoted text from the document it came from
// Money is handled in integer cents internally to avoid floating-point drift.

/** The value of an extracted field, or null. */
export function val(field) {
  if (field && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
    return field.value ?? null;
  }
  return null;
}

/** The quoted source text of an extracted field, or null. */
export function quote(field) {
  if (field && typeof field === 'object' && 'source' in field) return field.source ?? null;
  return null;
}

/** Dollars (number or "$1,234.50") -> integer cents, or null. */
export function toCents(amount) {
  if (amount == null || amount === '') return null;
  const n = typeof amount === 'string' ? Number(amount.replace(/[$,\s]/g, '')) : amount;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function centsToDollars(cents) {
  return cents == null ? null : Math.round(cents) / 100;
}

export function formatMoney(cents) {
  if (cents == null) return '—';
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Sum of cents values; null if any value is unknown. */
export function sumCents(values) {
  let total = 0;
  for (const v of values) {
    if (v == null) return null;
    total += v;
  }
  return total;
}

/** Accepts YYYY-MM-DD, M/D/YYYY or M/D/YY. Returns YYYY-MM-DD or null. */
export function normalizeDate(input) {
  if (!input) return null;
  const s = String(input).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return iso(year, +m[1], +m[2]);
  }
  return null;
}

function iso(y, mo, d) {
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

export function addDays(isoDate, days) {
  const d = normalizeDate(isoDate);
  if (!d) return null;
  const date = new Date(`${d}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function formatDate(isoDate) {
  const d = normalizeDate(isoDate);
  if (!d) return isoDate ?? '—';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

const PROVIDER_STOPWORDS = new Set([
  'the', 'llc', 'inc', 'pc', 'pa', 'pllc', 'md', 'do', 'corp', 'corporation', 'co', 'ltd', 'lp', 'llp',
]);

/** "St. Mary's Hospital, Inc." -> "st marys hospital" */
export function normalizeProvider(name) {
  if (!name) return null;
  const words = String(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !PROVIDER_STOPWORDS.has(w));
  return words.length ? words.join(' ') : null;
}

/** Same provider if the normalized names are equal or one contains the other. */
export function providersMatch(a, b) {
  const na = normalizeProvider(a);
  const nb = normalizeProvider(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  return short.length >= 5 && long.includes(short);
}

export function normalizeClaimNumber(claim) {
  if (!claim) return null;
  const s = String(claim).replace(/[^a-z0-9]/gi, '').toUpperCase();
  return s || null;
}
