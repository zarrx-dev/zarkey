/** The `q` of the request screen in front whose request has ended, if any. */
let finished: string | null = null;

/** Whether the request screen in front is finished, so a new request may replace it. */
export function requestFinished(): boolean {
  return finished !== null;
}

/**
 * Marks the request `q` as finished. Returns the undo, which leaves the mark of a newer request
 * alone.
 */
export function markRequestFinished(q: string): () => void {
  finished = q;
  return () => {
    if (finished === q) finished = null;
  };
}
