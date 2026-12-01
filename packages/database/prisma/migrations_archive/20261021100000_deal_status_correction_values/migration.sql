-- Oct-19 plan P3.1, part 1 of 2: the two new deal verification states.
-- Kept in its own migration because a value added with ALTER TYPE ... ADD VALUE cannot be used
-- until the adding transaction commits (20261021120000 inserts the edges that name them).
ALTER TYPE "public"."DealVerificationStatus" ADD VALUE IF NOT EXISTS 'correction_requested';
ALTER TYPE "public"."DealVerificationStatus" ADD VALUE IF NOT EXISTS 'abandoned';
