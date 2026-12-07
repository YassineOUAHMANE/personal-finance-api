export function createRandom(seed) {
  let state = seed >>> 0;

  // Returns a number in [0, 1)
  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // Returns an integer between min and max, both included
  function int(min, max) {
    return min + Math.floor(next() * (max - min + 1));
  }

  function pick(items) {
    return items[int(0, items.length - 1)];
  }

  // Picks an item with a probability proportional to its weight
  function weighted(items) {
    const total = items.reduce((sum, item) => sum + item.weight, 0);
    let roll = next() * total;
    for (const item of items) {
      roll -= item.weight;
      if (roll < 0) return item;
    }
    return items[items.length - 1];
  }

  // Version 4 UUID built from the sequence, so ids are stable across runs too
  function uuid() {
    const bytes = Array.from({ length: 16 }, () => int(0, 255));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  return { next, int, pick, weighted, uuid };
}
