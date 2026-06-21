import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace setError(res.error) with setError(res.error?.message || 'Error')
  content = content.replace(/(set[A-Za-z0-9_]*Error)\(([^)]*\.error)\)/g, "$1(typeof $2 === 'string' ? $2 : $2?.message || 'Error')");
  
  // Replace toast.error(res.error) with toast.error(typeof res.error === 'string' ? res.error : res.error?.message || 'Error')
  content = content.replace(/toast\.error\(([^)]*\.error)\)/g, "toast.error(typeof $1 === 'string' ? $1 : $1?.message || 'Error')");
  
  // Replace if (res.error === 'DUPLICATE_DOCUMENT') with if (res.error?.code === 'DUPLICATE_DOCUMENT' || res.error === 'DUPLICATE_DOCUMENT')
  content = content.replace(/res\.error === '([A-Z_]+)'/g, "(res.error?.code === '$1' || res.error === '$1')");

  if (content !== fs.readFileSync(file, 'utf-8')) {
    fs.writeFileSync(file, content);
    console.log(`Fixed state setter in ${file}`);
  }
}
