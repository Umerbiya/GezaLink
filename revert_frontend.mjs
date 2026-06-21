import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Revert {typeof error === 'string' ? error : error?.message} to {error}
  content = content.replace(/\{typeof error === 'string' \? error : error\?\.message\}/g, '{error as any}');

  // Revert res.error?.message || 'Error' back to res.error
  content = content.replace(/typeof res\.error === 'string' \? res\.error : res\.error\?\.message \|\| 'Error'/g, 'res.error as any');
  content = content.replace(/typeof \[a-z0-9A-Z_\]+ === 'string' \? ([a-z0-9A-Z_]+) : \1\?\.message \|\| 'Error'/g, '$1 as any');

  // Revert setXError(res.error.message) to setXError(res.error)
  content = content.replace(/(set[A-Za-z0-9_]*Error)\(res\.error\.message\)/g, '$1(res.error as any)');
  content = content.replace(/(toast\.error)\(res\.error\.message\)/g, '$1(res.error as any)');

  // Revert Duplicate Document
  content = content.replace(/\(res\.error\?\.code === 'DUPLICATE_DOCUMENT' \|\| res\.error === 'DUPLICATE_DOCUMENT'\)/g, "res.error === 'DUPLICATE_DOCUMENT'");
  content = content.replace(/res\.duplicateName/g, "(res as any).duplicateName");

  if (content !== fs.readFileSync(file, 'utf-8')) {
    fs.writeFileSync(file, content);
    console.log(`Reverted changes in ${file}`);
  }
}
