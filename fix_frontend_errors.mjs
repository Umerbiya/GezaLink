import fs from 'fs';
import { globSync } from 'glob';

const files = globSync('apps/portal/**/*.tsx');

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  // Replace `setError(res.error)` or `setTierError(res.error)` to `setError(res.error.message)`
  // Wait, the regex should be careful not to replace it if it's already .message
  // Let's replace res.error directly where it's passed to setter functions or toast.
  
  let newContent = content.replace(/(setError|setTierError|setStatusError|toast\.error)\(([^)]*\.error)\)/g, (match, funcName, errorRef) => {
    if (errorRef.endsWith('.message')) return match;
    return `${funcName}(${errorRef}.message)`;
  });

  // Also replace `if (res.error) return res.error;` if any? Usually UI doesn't return it.
  // Replace anything like `res.error` inside JSX {res.error} with {res.error.message}
  newContent = newContent.replace(/\{([a-zA-Z0-9_]+)\.error\}/g, (match, varName) => {
    return `{${varName}.error.message}`;
  });

  if (content !== newContent) {
    fs.writeFileSync(file, newContent);
    console.log(`Updated frontend error usage in ${file}`);
  }
}
