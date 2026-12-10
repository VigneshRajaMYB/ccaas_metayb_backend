import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function findJsFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return findJsFiles(fullPath);
    return entry.name.endsWith('.js') ? [fullPath] : [];
  }));
  return files.flat();
}

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]):/, '$1:');
const files = [
  ...await findJsFiles(path.join(root, 'src')),
  ...await findJsFiles(path.join(root, 'scripts')),
];

let hasErrors = false;
for (const file of files) {
  try {
    await run(process.execPath, ['--check', file]);
  } catch (error) {
    hasErrors = true;
    console.error(error.stderr?.trim() || error.message);
  }
}

if (hasErrors) {
  console.error('Build failed: syntax errors found');
  process.exit(1);
}

console.log(`Build succeeded: ${files.length} files checked`);
