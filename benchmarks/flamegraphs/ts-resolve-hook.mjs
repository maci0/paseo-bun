/**
 * Zero-dependency Node v22 ESM resolver hook for profiling TypeScript sources
 * inside `paseo/packages/*` directly with `node --experimental-transform-types --cpu-prof`.
 *
 * Resolves:
 *   - TypeScript NodeNext `.js` specifiers -> `.ts` / `.tsx`
 *   - Extensionless relative imports -> `.ts` / `.tsx` / `/index.ts`
 *   - `@/*` path alias -> `paseo/packages/app/src/*`
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_SRC = resolve(HERE, "../../paseo/packages/app/src");
const APP_PKG_URL = pathToFileURL(resolve(HERE, "../../paseo/packages/app/package.json")).href;

function tryResolveTs(baseDir, specifier) {
  const candidates = [];
  if (specifier.endsWith(".js")) {
    const stem = specifier.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`);
  } else if (!specifier.endsWith(".ts") && !specifier.endsWith(".tsx")) {
    candidates.push(
      `${specifier}.ts`,
      `${specifier}.tsx`,
      `${specifier}/index.ts`,
      `${specifier}/index.tsx`,
    );
  } else {
    candidates.push(specifier);
  }
  for (const candidate of candidates) {
    const abs = resolve(baseDir, candidate);
    if (existsSync(abs)) {
      return pathToFileURL(abs).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const hit = tryResolveTs(APP_SRC, specifier.slice(2));
      if (hit) {
        return { url: hit, shortCircuit: true };
      }
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (context.parentURL && (specifier.startsWith(".") || specifier.startsWith("/"))) {
        const hit = tryResolveTs(dirname(fileURLToPath(context.parentURL)), specifier);
        if (hit) {
          return { url: hit, shortCircuit: true };
        }
      } else if (!specifier.startsWith(".") && !specifier.startsWith("/") && !specifier.startsWith("node:")) {
        return nextResolve(specifier, { ...context, parentURL: APP_PKG_URL });
      }
      throw err;
    }
  },
});
