// Module hook for scripts that import the app's TypeScript: the app imports '../model/diet' without an
// extension (Vite resolves it), so a failed relative import is retried with .ts and .tsx. Node strips the
// types itself (Node 23.6+, or --experimental-strip-types on 22).
//
//   node --import ./scripts/ts-register.mjs scripts/coverage.mjs <app path>
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (e?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\.{1,2}\//.test(specifier)) throw e;
    for (const ext of ['.ts', '.tsx']) {
      try {
        return await next(specifier + ext, context);
      } catch {
        // try the next extension
      }
    }
    throw e;
  }
}
