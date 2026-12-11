/**
 * Next.js loads a module once for the instrumentation hook (the scheduled prefetch) and again for
 * each route bundle (the /status page, the API routes). Module-level Maps are then separate copies,
 * so a pause set by one copy is not seen by the other and the same site is asked twice. State that
 * must hold for the whole process lives here, on globalThis, keyed by name.
 */
type Store = Map<string, unknown>;
const holder = globalThis as typeof globalThis & { __simdiacikSharedState?: Store };

export function sharedState<T>(key: string, create: () => T): T {
  const store = (holder.__simdiacikSharedState ??= new Map());
  if (!store.has(key)) store.set(key, create());
  return store.get(key) as T;
}
