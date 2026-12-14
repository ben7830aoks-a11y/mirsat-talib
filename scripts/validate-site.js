'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const ignored = new Set(['node_modules', '.git']);
const errors = [];
const jsFiles = [];
const htmlFiles = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile()) {
      if (entry.name.endsWith('.js')) jsFiles.push(full);
      if (entry.name.endsWith('.html')) htmlFiles.push(full);
    }
  }
}
walk(root);

for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    errors.push(`JavaScript syntax error in ${path.relative(root, file)}:\n${result.stderr || result.stdout}`);
  }
}

for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  const refs = [...html.matchAll(/(?:src|href)\\s*=\\s*["']([^"'#]+)["']/gi)].map(m => m[1]);
  for (const ref of refs) {
    if (/^(?:https?:|data:|mailto:|tel:|javascript:|\\/\\/)/i.test(ref)) continue;
    const clean = ref.split(/[?#]/, 1)[0];
    if (!clean) continue;
    const target = path.resolve(path.dirname(file), clean);
    if (!target.startsWith(root + path.sep) && target !== root) {
      errors.push(`Reference escapes project root in ${path.relative(root, file)}: ${ref}`);
    } else if (!fs.existsSync(target)) {
      errors.push(`Missing local asset in ${path.relative(root, file)}: ${ref}`);
    }
  }
}

try {
  JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
} catch (error) {
  errors.push(`Invalid or missing manifest.json: ${error.message}`);
}

if (errors.length) {
  console.error(errors.join('\\n\\n'));
  process.exitCode = 1;
} else {
  console.log(`Site validation passed: ${jsFiles.length} JavaScript files checked and local HTML assets resolved.`);
}
