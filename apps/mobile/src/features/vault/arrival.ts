import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ArrivalKind } from "../../lib/arrival-logic";
import { reduceMotionOn } from "../../lib/reduce-motion";

/** Longest after the change that a row may still start its motion. */
const FRESH_MS = 1500;

/** Rows to show as new in the list of one folder, "" at the top. */
export type Arrival = {
  kind: ArrivalKind;
  folder: string;
  paths: string[];
  at: number;
  /** Keys of the rows that have played, so none plays twice. */
  played: Set<string>;
};

let pending: Arrival | null = null;
const listeners = new Set<() => void>();

export function setArrival(kind: ArrivalKind, folder: string, paths: string[]) {
  pending = { kind, folder, paths, at: Date.now(), played: new Set() };
  for (const listener of listeners) listener();
}

/** Hands the arrival to the screen of its folder once. */
function take(folder: string): Arrival | null {
  const found = pending;
  if (found?.folder !== folder) return null;
  pending = null;
  return Date.now() - found.at < FRESH_MS ? found : null;
}

/** The arrival for the list of `folder`, taken while its screen is in front. */
export function useArrival(folder: string): Arrival | null {
  const [arrival, setState] = useState<Arrival | null>(null);
  useFocusEffect(
    useCallback(() => {
      const claim = () => {
        const next = take(folder);
        if (next && !reduceMotionOn()) setState(next);
      };
      claim();
      listeners.add(claim);
      return () => {
        listeners.delete(claim);
      };
    }, [folder]),
  );
  return arrival;
}

/** The motion this row plays now, if any; a row that comes back plays none. */
export function useArrivalKind(
  arrival: Arrival | null,
  key: string,
): ArrivalKind | undefined {
  const kind = useMemo(
    () =>
      arrival && !arrival.played.has(key) && Date.now() - arrival.at < FRESH_MS
        ? arrival.kind
        : undefined,
    [arrival, key],
  );
  useEffect(() => {
    if (kind) arrival?.played.add(key);
  }, [kind, arrival, key]);
  return kind;
}
