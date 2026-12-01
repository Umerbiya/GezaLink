-- Oct-19 plan P4.7, part 1 of 2: the resolutions a deal or payout dispute can end in.
-- Kept in its own migration because a value added with ALTER TYPE ... ADD VALUE cannot be used
-- until the adding transaction commits (20261023130000 and resolveDispute use them).
--   no_action        a deal dispute reviewed with no money involved
--   payout_released  the hold on a payout is lifted and the payout may proceed
--   payout_rejected  the hold is lifted and the payout is rejected
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'no_action';
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'payout_released';
ALTER TYPE "public"."DisputeResolution" ADD VALUE IF NOT EXISTS 'payout_rejected';
