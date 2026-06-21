import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Revert {error?.message || error} to {error}
  let newContent = content.replace(/\{error\?\.message \|\| error\}/g, '{error}');
  
  // Revert {res.error?.message || res.error} to {res.error.message}
  newContent = newContent.replace(/\{res\.error\?\.message \|\| res\.error\}/g, '{res.error.message}');

  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Reverted JSX interpolation in ${file}`);
  }
}
