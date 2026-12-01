/**
 * @Gezalink/database
 *
 * Unified Prisma schema host and client singleton for the Gezalink monorepo.
 * All workspace packages import database access from this package.
 *
 * Usage:
 *   import prisma from '@Gezalink/database';
 *   import { PrismaClient, Listing, UserRole } from '@Gezalink/database';
 */

// Re-export the singleton client as the default export
export { default } from './client';
export { default as prisma } from './client';

export type * from '@prisma/client';
// Runtime enums. Only the ones the schema still has (S2.3 removed the v1 workflow enums with their tables).
export {
  Prisma,
  PrismaClient,
  UserRole,
  AccountType,
  ProfileStatus,
  PropertyType,
  ListingPurpose,
  ListingStatus,
  ListingCategory,
  ConstructionStatus,
  MediaUploadSource,
  WatermarkStatus,
  PaymentStatus,
  NotificationChannel,
  NotificationStatus,
  VerificationKind,
  VerificationStatus
} from '@prisma/client';
