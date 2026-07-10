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
export {
  Prisma,
  PrismaClient,
  UserRole,
  PropertyType,
  ListingPurpose,
  ListingStatus,
  ListingTier,
  ConstructionStatus,
  FurnishingStatus,
  BrokerTier,
  ShowingStatus,
  MediaUploadSource,
  WatermarkStatus,
  DisputeResolution,
  RenewalStatus,
  LedgerEntryType,
  LeadStatus,
  AuditAction,
  PaymentChannel,
  PaymentStatus,
  NotificationChannel,
  NotificationStatus,
  LegalDocumentType,
  ListingSource,
  VerificationStatus,
  AssignmentStatus
} from '@prisma/client';
