/**
 * Things there may be only one of in this server. The built app loads a module once for its API and again for its pages and forms, so a
 * variable at the top of a file can exist several times. A limit that is counted in one of those doesn't hold in the others.
 */
const holder = globalThis as unknown as { lostack?: Map<string, unknown> }

export function shared<T>(name: string, make: () => T): T {
  const all = (holder.lostack ??= new Map<string, unknown>())
  if (!all.has(name)) all.set(name, make())
  return all.get(name) as T
}
