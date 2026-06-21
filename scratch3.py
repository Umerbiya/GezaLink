import re

with open('prisma/schema.prisma', 'r') as f:
    content = f.read()

# Replace Transaction[] with ListingTransaction[] if we want to keep it, 
# or just drop transactions Transaction[] since we only have executed_by now.
# But wait, Prisma requires the back-relations to match the forward relations exactly.
# Let's see what is needed.

content = content.replace('transactions     Transaction[]', '')
content = content.replace('transactions Transaction[]', '')

# For Profile, it now needs:
# listing_transactions_executed ListingTransaction[]
# ledger_entries_received TransactionLedgerEntry[]
# commission_settings_updated CommissionSetting[]
profile_additions = """
  listing_transactions_executed ListingTransaction[]
  ledger_entries_received TransactionLedgerEntry[]
  commission_settings_updated CommissionSetting[]
"""
# insert before @@map("profiles")
content = content.replace('@@map("profiles")', profile_additions + '\n  @@map("profiles")')

with open('prisma/schema.prisma', 'w') as f:
    f.write(content)
