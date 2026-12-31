// One synchronous look at a page. What it works out is kept until it ends and no
// longer, since the page changes between looks. Never for code that writes to
// the page or runs page code.

let kept: Map<object, Map<unknown, unknown>> | null = null;

/** Runs `read` as one look; a look inside another is part of it. */
export function look<T>(read: () => T): T {
  if (kept) {
    return read();
  }
  kept = new Map();
  try {
    return read();
  } finally {
    kept = null;
  }
}

export function looking(): boolean {
  return kept !== null;
}

/** The notes of this look under `owner`; outside a look they are dropped. */
export function notes<K, V>(owner: object): Map<K, V> {
  let map = kept?.get(owner) as Map<K, V> | undefined;
  if (!map) {
    map = new Map<K, V>();
    kept?.set(owner, map);
  }
  return map;
}

/** `work`, done only once for each key within a look. */
export function oncePerLook<K, V>(work: (key: K) => V): (key: K) => V {
  return (key) => {
    if (!kept) {
      return work(key);
    }
    const known = notes<K, V>(work);
    if (!known.has(key)) {
      known.set(key, work(key));
    }
    return known.get(key) as V;
  };
}
