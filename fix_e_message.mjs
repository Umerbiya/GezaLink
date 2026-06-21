import fs from 'fs';

const files = [
  'packages/api/src/listings.ts',
  'packages/api/src/notifications.ts',
  'packages/api/src/geography.ts',
  'packages/api/src/profile.ts',
  'packages/api/src/users.ts',
  'packages/api/src/transactions.ts',
  'packages/api/src/brokers.ts'
];

for (const file of files) {
  let content = fs.readFileSync(file, 'utf-8');

  content = content.replace(/error:\s*appError\([^,]+,\s*e\.message\)/g, "error: appError('INTERNAL', 'An unexpected error occurred')");
  content = content.replace(/error:\s*appError\([^,]+,\s*error\.message\s*\|\|\s*'([^']+)'\)/g, "error: appError('INTERNAL', '$1')");
  content = content.replace(/error:\s*appError\([^,]+,\s*error\?\.message\s*\?\?\s*'([^']+)'\)/g, "error: appError('INTERNAL', '$1')");
  content = content.replace(/error:\s*appError\([^,]+,\s*err\.message\)/g, "error: appError('COMMISSION_SPLIT_INVALID', 'Invalid commission split')");

  fs.writeFileSync(file, content);
  console.log(`Cleaned up e.message in ${file}`);
}
