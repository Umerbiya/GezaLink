import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('packages/api/src/**/*.ts');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // If the file starts with an import and then has 'use server', swap them
  if (content.startsWith("import { err, appError } from './errors';\n'use server';")) {
    content = content.replace(
      "import { err, appError } from './errors';\n'use server';",
      "'use server';\nimport { err, appError } from './errors';"
    );
    fs.writeFileSync(file, content);
    console.log(`Fixed use server in ${file}`);
  }
}
