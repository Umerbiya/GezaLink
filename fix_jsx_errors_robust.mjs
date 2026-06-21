import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace {error} and { error } with {typeof error === 'string' ? error : error?.message}
  let newContent = content.replace(/\{error\}/g, "{typeof error === 'string' ? error : error?.message}");
  newContent = newContent.replace(/\{\s*error\s*\}/g, "{typeof error === 'string' ? error : error?.message}");
  
  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Updated robust JSX interpolation in ${file}`);
  }
}
