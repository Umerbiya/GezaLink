import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('packages/api/src/**/*.ts');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Simply replace path.basename(file, '.ts') with a static string
  const newContent = content.replace(/\$\{path\.basename\(file,\s*'\.ts'\)\}/g, 'Action');

  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Fixed path.basename in ${file}`);
  }
}
