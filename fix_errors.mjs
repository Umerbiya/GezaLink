import fs from 'fs';
import path from 'path';
import { globSync } from 'glob';

const files = globSync('packages/api/src/**/*.ts');

const codeMap = {
  'Unauthorized': 'UNAUTHORIZED',
  'Forbidden': 'FORBIDDEN',
  'Not authorized': 'UNAUTHORIZED',
  'DUPLICATE_DOCUMENT': 'CONFLICT',
  'OWNERSHIP_NOT_VERIFIED': 'OWNERSHIP_NOT_VERIFIED'
};

function determineCode(message) {
  if (message.includes('Unauthorized') || message.includes('Not authorized')) return 'UNAUTHORIZED';
  if (message.includes('Forbidden') || message.includes('SubCity Admins cannot')) return 'FORBIDDEN';
  if (message.includes('not found') || message.includes('Not found')) return 'NOT_FOUND';
  if (message.includes('already exists') || message.includes('Cannot delete')) return 'CONFLICT';
  return 'VALIDATION_ERROR'; // Default for things like "reason is required", etc.
}

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace { data: null, error: 'string' }
  const regex = /error:\s*'([^']+)'/g;
  const newContent = content.replace(regex, (match, msg) => {
    const code = codeMap[msg] || determineCode(msg);
    return `error: appError('${code}', '${msg}')`;
  });

  if (content !== newContent) {
    let finalContent = newContent;
    if (!finalContent.includes("import { err")) {
      finalContent = `import { err, appError } from './errors';\n${finalContent}`;
    } else if (!finalContent.includes("appError")) {
      finalContent = finalContent.replace("import { err }", "import { err, appError }");
    }
    fs.writeFileSync(file, finalContent);
    console.log(`Updated explicit errors in ${file}`);
  }
}
