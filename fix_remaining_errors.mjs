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

  content = content.replace(/error:\s*e\.message,\s*total:\s*0/g, "error: appError('INTERNAL', e.message), total: 0");
  content = content.replace(/error:\s*e\.message\s*\}/g, "error: appError('INTERNAL', e.message) }");
  content = content.replace(/error:\s*error\.message\s*\|\|\s*'([^']+)'/g, "error: appError('INTERNAL', error.message || '$1')");
  content = content.replace(/error:\s*error\?\.message\s*\?\?\s*'([^']+)'/g, "error: appError('INTERNAL', error?.message ?? '$1')");
  content = content.replace(/error:\s*err\.message\s*\}/g, "error: appError('COMMISSION_SPLIT_INVALID', err.message) }");

  fs.writeFileSync(file, content);
  console.log(`Fixed raw errors in ${file}`);
}
