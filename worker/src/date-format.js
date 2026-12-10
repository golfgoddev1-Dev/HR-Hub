// Building an Intl.DateTimeFormat costs about 60x more CPU than using one, and
// the Workers Free plan allows 10 ms per request. Reuse one per locale+options.
const cache = new Map();

export function dateFormat(locale, options) {
  const key = `${locale}${JSON.stringify(options)}`;
  let formatter = cache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    cache.set(key, formatter);
  }
  return formatter;
}
