import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('packages/api/src/**/*.ts');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace path.basename
  const newContent = content.replace(/console\.error\(`\[\$\{path\.basename\(file, '\.ts'\)\}\] Error:`,\s*e\);/g, "console.error('[Error]', e);");

  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Fixed console.error in ${file}`);
  }
}
