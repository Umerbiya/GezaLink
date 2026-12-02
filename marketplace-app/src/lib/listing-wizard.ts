/**
 * The 7-step listing wizard's rules, from `packages/api-client/src/shared/listing-wizard.ts` (S3.6). The portal runs a held-identical
 * copy and both suites run `packages/core-sdk/src/__fixtures__/listing-wizard.json`, so the app and the web wizard cannot disagree
 * about what a step needs. The server still decides (the contract's zod schema on every call, then the submit gate and the six
 * automated checks); this keeps a lister from walking past an empty field.
 */
import { listingWizard as w } from '@Gezalink/api-client';

export type WizardStep = w.WizardStep;
export type WizardValues = w.WizardValues;
export type FieldError = w.FieldError;
export type Amenity = w.Amenity;
export type SavePayload = w.SavePayload;
export type DetailLike = w.DetailLike;
export type PhotoHintKind = w.PhotoHint;

export const WIZARD_STEPS = w.WIZARD_STEPS;
export const PROPERTY_TYPES = w.PROPERTY_TYPES;
export const PURPOSES = w.PURPOSES;
export const CONSTRUCTION_STATUSES = w.CONSTRUCTION_STATUSES;
export const AMENITIES = w.AMENITIES;
export const LIMITS = w.LIMITS;
export const STEP_FIELDS = w.STEP_FIELDS;
export const MAX_PHOTO_BYTES = w.MAX_PHOTO_BYTES;
export const DEFAULT_MAP_CENTER = w.DEFAULT_MAP_CENTER;

export const emptyValues = w.emptyValues;
export const fromDetail = w.fromDetail;
export const toPayload = w.toPayload;
export const validateStep = w.validateStep;
export const firstIncompleteStep = w.firstIncompleteStep;
export const stepForField = w.stepForField;
export const isAutosaveStatus = w.isAutosaveStatus;
export const isEditableInWizard = w.isEditableInWizard;
export const photoHint = w.photoHint;
export const moveId = w.moveId;
export const dropBefore = w.dropBefore;
