#!/bin/bash
echo "=== 1.1 Auth Routes ==="
grep -r "password" apps/portal/src/app/auth --include="*.tsx" -A 5
grep -r "resetPasswordForEmail" apps/portal/src --include="*.ts" --include="*.tsx"

echo "=== 1.2 Middleware ==="
grep -r "prisma\|require('fs')\|require('crypto')" apps/portal/middleware.ts 2>/dev/null
grep -r "jwt\|JWT\|role.*token\|token.*role" apps/portal/middleware.ts 2>/dev/null

echo "=== 1.3 Session Store ==="
grep -r "useStore\|createStore\|create(" apps/portal/components --include="*.ts" --include="*.tsx" -A 20 2>/dev/null
grep -r "jwtDecode\|jwt_decode\|session\.user\.role\|token\.role" apps/portal packages/api --include="*.ts" --include="*.tsx"

echo "=== 1.4 API Layer Conventions ==="
grep -r "throw new Error\|throw error\|throw err" packages/api/src --include="*.ts" | grep -v "//\|test\|spec" | head -20

echo "=== 2.2 Navigation Matrix ==="
grep -r "allowedRoles\|RoleGuard\|redirect.*unauthorized" apps/portal/src/app/(portal) --include="*.tsx" --include="*.ts" -l

echo "=== 3 GEOGRAPHY MANAGEMENT ==="
grep -r "P2003\|ForeignKeyViolation\|onDelete.*Restrict" packages/api/src/geography.ts
grep -r "AuditLog\|audit_log\|auditLog" packages/api/src/geography.ts

echo "=== 4 USER MANAGEMENT ==="
grep -r "inviteUserByEmail\|admin\.createUser" packages/api/src --include="*.ts"
grep -r "NEXT_PUBLIC.*SERVICE\|NEXT_PUBLIC.*service" . --include="*.ts" --include="*.tsx" --include="*.env*"

echo "=== 6 BROKER ONBOARDING ==="
grep -r "compliance_flag" packages/api/src --include="*.ts" -A 5 | grep -i listing

echo "=== 7 LISTING CREATION ==="
grep -r "parseFloat\|Number(\|Math\.\|\.toFixed" packages/api/src/listings.ts packages/api/src/commission.ts 2>/dev/null

echo "=== 8 LISTING LIFECYCLE ==="
grep -r "activated_at\|expires_at\|last_renewed_at\|is_public\|status.*active" packages/api/src --include="*.ts" -B 2 -A 15

echo "=== 9 MEDIA UPLOAD ==="
grep -r "mimetype\|mimeType\|content-type\|magic.*bytes\|file-type" packages/api/src --include="*.ts" -A 5

echo "=== 11 LEAD INTAKE ==="
grep -r "anti_leakage_threshold\|free_tier_price_threshold\|30000\|threshold" packages/api/src/leads.ts 2>/dev/null
grep -r "tc_accepted_at" packages/api/src --include="*.ts" -A 5
grep -r "prospect_contact\|velocity\|count.*lead\|lead.*count" packages/api/src/leads.ts 2>/dev/null
grep -r "assigned_subcity_admin_id" packages/api/src/leads.ts 2>/dev/null -A 5

echo "=== 13 DEAL CLOSURE ==="
grep -r "\$transaction" packages/api/src/transactions.ts -A 150 | grep -A 80 "closeListingDeal\|closeDeal"

echo "=== 23 SECURITY HARDENING ==="
grep -r '"use server"' packages/api/src apps/portal/src --include="*.ts" -l | while read f; do
  if ! grep -q "getServerSession\|session\|auth\|profile\|ensureListingActor\|getMyProfile" "$f"; then
    echo "MISSING AUTH CHECK: $f"
  fi
done

echo "=== 23.6 Pagination ==="
grep -r "skip:\|\.skip(\|OFFSET\b" packages/api/src --include="*.ts" | grep -v "test\|spec\|//.*skip"

echo "=== 24.5 Error Boundary ==="
grep -rn "throw new Error\|throw error\|throw err" packages/api/src --include="*.ts" | grep -v "//\|test\|COMMISSION_SPLIT_INVALID\|OWNERSHIP_NOT_VERIFIED" | head -10

echo "=== 25 ISOLATION ==="
grep -r "prisma\.listing\.find\|prisma\.listing\.count" packages/api/src --include="*.ts" -A 20 | grep -v "sub_city_id\|subCityId\|sub_city" | head -20
