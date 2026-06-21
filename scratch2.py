import re

with open('prisma/schema.prisma', 'r') as f:
    content = f.read()

# Replace Transaction model
new_transaction_model = """
model ListingTransaction {
  id              String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  listing_id      String   @unique @db.Uuid
  listing         Listing  @relation(fields: [listing_id], references: [id], onDelete: Restrict, map: "fk_listing_transaction_listing")
  closing_price   Decimal  @db.Decimal(15, 2)
  closed_at       DateTime @db.Timestamptz(6)
  executed_by_id  String   @db.Uuid
  executed_by     Profile  @relation(fields: [executed_by_id], references: [id], onDelete: Restrict, map: "fk_listing_transaction_executor")

  ledger_entries  TransactionLedgerEntry[]
  payments        Payment[]

  @@map("listing_transactions")
  @@schema("public")
}
"""

# Replace TransactionLedgerEntry model
new_ledger_model = """
model TransactionLedgerEntry {
  id             String      @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  transaction_id String      @db.Uuid
  transaction    ListingTransaction @relation(fields: [transaction_id], references: [id], onDelete: Restrict, map: "fk_ledger_transaction")

  recipient_id   String      @db.Uuid
  recipient      Profile     @relation(fields: [recipient_id], references: [id], onDelete: Restrict, map: "fk_ledger_recipient")

  amount         Decimal         @db.Decimal(15, 2)
  entry_type     LedgerEntryType
  created_at     DateTime @default(now()) @db.Timestamptz(6)

  @@index([transaction_id])
  @@index([recipient_id])
  @@map("transaction_ledger_entries")
  @@schema("public")
}
"""

content = re.sub(r'model Transaction\s*{[^}]+}', new_transaction_model.strip(), content)
content = re.sub(r'model TransactionLedgerEntry\s*{[^}]+}', new_ledger_model.strip(), content)

# Update relations in Listing
content = content.replace('transaction Transaction?', 'listing_transaction ListingTransaction?')

# Update relations in ShowingRequest
content = content.replace('transaction Transaction?', 'listing_transaction ListingTransaction?')

# Update Payment
content = content.replace('transaction    Transaction', 'transaction    ListingTransaction')

with open('prisma/schema.prisma', 'w') as f:
    f.write(content)
