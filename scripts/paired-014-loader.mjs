// Select the same detached source tuple for BOTH complete test runners.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { roots, selectedDependencyPath } from "./paired-014-roots.mjs";
registerHooks({ resolve(specifier, context, nextResolve) {
  const selected = selectedDependencyPath(specifier);
  if (selected) return nextResolve(pathToFileURL(selected).href, context);
  for (const [name, root] of Object.entries(roots)) {
    const marker = `/${name}/`;
    if (specifier.includes(marker)) return nextResolve(pathToFileURL(resolve(root, specifier.slice(specifier.indexOf(marker) + marker.length))).href, context);
  }
  return nextResolve(specifier, context);
} });
