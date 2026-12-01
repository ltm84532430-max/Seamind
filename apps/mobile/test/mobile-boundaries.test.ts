import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = resolve(mobileRoot, 'src');
const desktopRoot = resolve(mobileRoot, '../desktop');

async function listSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = resolve(directory, entry.name);
      if (entry.isDirectory()) return listSourceFiles(entryPath);
      return /\.[cm]?[jt]sx?$/.test(entry.name) ? [entryPath] : [];
    }),
  );
  return nested.flat();
}

function importSpecifiers(source: string): string[] {
  const matches = source.matchAll(
    /\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  );
  return Array.from(matches, (match) => match[1] ?? match[2]);
}

test('mobile source does not import the desktop app', async () => {
  const files = await listSourceFiles(sourceRoot);
  const desktopImports: string[] = [];

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const specifier of importSpecifiers(source)) {
      if (specifier.startsWith('.')) {
        const importedPath = resolve(dirname(file), specifier);
        const pathFromDesktop = relative(desktopRoot, importedPath);
        if (
          pathFromDesktop === '' ||
          (!pathFromDesktop.startsWith(`..${sep}`) && pathFromDesktop !== '..')
        ) {
          desktopImports.push(`${relative(mobileRoot, file)} -> ${specifier}`);
        }
      } else if (
        /^(?:apps\/desktop|@markmap\/desktop)(?:\/|$)/.test(specifier)
      ) {
        desktopImports.push(`${relative(mobileRoot, file)} -> ${specifier}`);
      }
    }
  }

  expect(desktopImports).toEqual([]);
});

test('Android debug cleartext access is limited to the local Tauri dev origin', async () => {
  const androidRoot = resolve(mobileRoot, 'src-tauri/gen/android/app');
  const tauriConfig = JSON.parse(
    await readFile(resolve(mobileRoot, 'src-tauri/tauri.conf.json'), 'utf8'),
  );
  const gradle = await readFile(
    resolve(androidRoot, 'build.gradle.kts'),
    'utf8',
  );
  const debugManifest = await readFile(
    resolve(androidRoot, 'src/debug/AndroidManifest.xml'),
    'utf8',
  );
  const networkConfig = await readFile(
    resolve(androidRoot, 'src/debug/res/xml/network_security_config.xml'),
    'utf8',
  );

  expect(gradle).not.toContain(
    'manifestPlaceholders["usesCleartextTraffic"] = "true"',
  );
  expect(tauriConfig.build.devUrl).toBe('http://localhost:1421');
  expect(debugManifest).toContain(
    'android:networkSecurityConfig="@xml/network_security_config"',
  );
  expect(networkConfig).toContain(
    '<base-config cleartextTrafficPermitted="false" />',
  );
  expect(networkConfig).toContain(
    '<domain includeSubdomains="false">tauri.localhost</domain>',
  );
});
