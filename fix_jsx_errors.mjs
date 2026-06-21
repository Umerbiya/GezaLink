import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace {error} and { error } with {error?.message}
  let newContent = content.replace(/\{error\}/g, '{error?.message || error}');
  newContent = newContent.replace(/\{\s*error\s*\}/g, '{error?.message || error}');
  
  // Replace {res.error} with {res.error.message}
  newContent = newContent.replace(/\{res\.error\}/g, '{res.error?.message || res.error}');

  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Updated JSX interpolation in ${file}`);
  }
}
