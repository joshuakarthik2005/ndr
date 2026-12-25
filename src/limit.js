// Small in-memory limit for public routes: at most `max` hits per key in each window.
export function createLimiter(max, windowMs = 60_000, now = Date.now) {
  const hits = new Map();
  let windowStart = now();
  return (key) => {
    if (now() - windowStart >= windowMs) {
      hits.clear();
      windowStart = now();
    }
    const count = (hits.get(key) || 0) + 1;
    hits.set(key, count);
    return count <= max;
  };
}
