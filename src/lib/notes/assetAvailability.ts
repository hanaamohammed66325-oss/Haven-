/** Pending immutable downloads are account-scoped; readers wait for their asset,
 * independently of the remaining library transfer. Nothing is persisted here. */
type AssetRegistration = { promise: Promise<void>; finish: (error?: unknown) => void };
const pending = new Map<string, AssetRegistration>();
const requested = new Map<string, Set<string>>();
const listeners = new Map<string, Set<() => void>>();
const keyFor = (scope: string, id: string) => JSON.stringify([scope,id]);
export function pendingNoteAsset(scope: string, id: string): Promise<void> | undefined {
  const promise=pending.get(keyFor(scope,id))?.promise;
  if(promise){const priorities=requested.get(scope) ?? new Set<string>();priorities.delete(id);priorities.add(id);requested.set(scope,priorities);}
  return promise;
}
export function prioritizedNoteAssets(scope: string): string[] { return [...(requested.get(scope) ?? [])].reverse(); }
export function onNoteAssetAvailable(scope: string, id: string, listener: () => void) {
  const key = keyFor(scope, id), group = listeners.get(key) ?? new Set();
  group.add(listener);
  listeners.set(key, group);
  return () => { group.delete(listener); if (!group.size) listeners.delete(key); };
}
export function registerNoteAsset(scope: string, id: string) {
  const key = keyFor(scope,id);
  const existing = pending.get(key);
  if (existing) return existing;
  let finish!: (error?: unknown) => void;
  const promise = new Promise<void>((resolve,reject) => { finish = error => error ? reject(error) : resolve(); });
  const registration = { promise, finish };
  pending.set(key,registration);
  void promise.then(() => { listeners.get(key)?.forEach(listener => listener()); }, () => {});
  void promise.catch(() => {}).finally(() => { if (pending.get(key) === registration) { pending.delete(key);const priorities=requested.get(scope);priorities?.delete(id);if(!priorities?.size)requested.delete(scope); } });
  return registration;
}
