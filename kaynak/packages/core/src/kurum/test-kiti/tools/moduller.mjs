// Finds the project file an import points at. Shared by the test id audit and the page discovery.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Import shortcuts of the UI project: tsconfig/jsconfig "paths" and "baseUrl", importAliases from
 * heal.config.json, the common "@/" and "~/", and bare paths under src ("components/Foo").
 * Each entry: [prefix, target folder or file, exact match].
 */
export function loadAliases(uiRoot, declared = {}) {
  const list = [];
  let baseUrl;
  for (const name of ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json']) {
    const file = path.join(uiRoot, name);
    if (!existsSync(file)) continue;
    try {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
      const compiler = JSON.parse(text).compilerOptions ?? {};
      if (compiler.baseUrl) baseUrl ??= path.resolve(uiRoot, compiler.baseUrl);
      for (const [pattern, targets] of Object.entries(compiler.paths ?? {})) {
        for (const target of targets) {
          list.push([pattern.replace(/\*$/, ''), path.resolve(baseUrl ?? uiRoot, target.replace(/\*$/, '')), !pattern.endsWith('*')]);
        }
      }
    } catch { /* not plain JSON; the fallbacks below still apply */ }
  }
  for (const [prefix, target] of Object.entries(declared ?? {})) list.push([prefix, path.resolve(uiRoot, target), false]);
  list.push(['@/', path.join(uiRoot, 'src'), false], ['~/', path.join(uiRoot, 'src'), false]);
  for (const root of [baseUrl, path.join(uiRoot, 'src'), uiRoot].filter(Boolean)) list.push(['', root, false]);
  return list;
}

export function tryFile(base) {
  const extensions = ['.tsx', '.jsx', '.ts', '.js'];
  const tries = [base, ...extensions.map(ext => base + ext), ...extensions.map(ext => path.join(base, `index${ext}`))];
  return tries.find(file => /\.(tsx|jsx|ts|js)$/.test(file) && existsSync(file));
}

/** { file } for a project file; { missing: true } when it should be one but is not there; {} for a package. */
export function resolveSpecifier(dir, specifier, aliases) {
  if (specifier.startsWith('.')) {
    const file = tryFile(path.resolve(dir, specifier));
    return file ? { file } : { missing: !/\.(s?css|less|svg|png|jpe?g|gif|json|woff2?)$/.test(specifier) };
  }
  let declaredAlias = false;
  for (const [prefix, target, exact] of aliases) {
    if (exact ? specifier !== prefix : !specifier.startsWith(prefix)) continue;
    const file = tryFile(exact ? target : path.join(target, specifier.slice(prefix.length)));
    if (file && !file.includes(`${path.sep}node_modules${path.sep}`)) return { file };
    if (prefix) declaredAlias = true;
  }
  return { missing: declaredAlias };
}
