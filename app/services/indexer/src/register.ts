// Module resolution hook, loaded with `node --import ./src/register.ts` before the entry point.
//
// Node runs the TypeScript sources directly (type stripping) but, like any ESM loader, requires
// explicit file extensions. app/packages/art writes its relative imports without extension
// ("./catalog"), the bundler convention. This hook retries such a specifier with ".ts" when the
// importing file is itself TypeScript, so the art package can be imported from source without a
// build step. It touches nothing else; if the art package ever uses explicit extensions, the hook
// simply never fires.

import { registerHooks } from "node:module";

const HAS_EXTENSION = /\.[cm]?[jt]sx?$|\.json$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (e) {
      const relative = specifier.startsWith("./") || specifier.startsWith("../");
      if (relative && !HAS_EXTENSION.test(specifier) && context.parentURL?.endsWith(".ts")) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw e;
    }
  },
});
