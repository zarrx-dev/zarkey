import type { MoveItem } from "../../lib/move-plan";

/**
 * What the Move screen was opened with. Kept in memory rather than in the route
 * params: the paths can be long, and after a restart there is nothing to move.
 */
type MoveDraft = {
  items: MoveItem[];
  /** The folder the user is in, "" at the top. */
  base: string;
  /** The move was made. */
  onMoved: () => void;
};

let draft: MoveDraft | null = null;

export function setMoveDraft(next: MoveDraft | null) {
  draft = next;
}

export function getMoveDraft(): MoveDraft | null {
  return draft;
}
