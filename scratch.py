import re

with open('prisma/schema.prisma', 'r') as f:
    content = f.read()

# Append CommissionSetting
commission_setting_model = """
// ============================================================================
// COMMISSION SETTINGS
// ============================================================================

model CommissionSetting {
  id                        String       @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  sourcing_type             SourcingType @unique
  broker_share_percentage   Decimal      @db.Decimal(5, 2)
  agent_share_percentage    Decimal      @db.Decimal(5, 2)
  platform_share_percentage Decimal      @db.Decimal(5, 2)

  updated_at   DateTime @default(now()) @updatedAt @db.Timestamptz(6)
  updated_by_id String   @db.Uuid
  updated_by   Profile  @relation(fields: [updated_by_id], references: [id], onDelete: Restrict)

  @@map("commission_settings")
  @@schema("public")
}
"""

if "model CommissionSetting" not in content:
    content += commission_setting_model

with open('prisma/schema.prisma', 'w') as f:
    f.write(content)
