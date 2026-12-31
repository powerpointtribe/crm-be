import { Types } from 'mongoose';

/**
 * Remove blank values from id fields before they reach a model.
 *
 * Id fields are stored as ObjectIds, so an empty string (a blank CSV cell or
 * an unset form field) is not a valid value. Blank scalars are removed and
 * blank entries are dropped from arrays. Anything else is left for the schema
 * to accept or reject, so a wrong value is reported instead of saved.
 */
export function dropBlankIds<T extends Record<string, any>>(
  data: T,
  fields: readonly string[],
): T {
  if (!data) return data;
  for (const field of fields) {
    const value = data[field];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '') delete (data as any)[field];
      else (data as any)[field] = trimmed;
    } else if (Array.isArray(value)) {
      (data as any)[field] = value
        .map((v) => (typeof v === 'string' ? v.trim() : v))
        .filter((v) => v !== '' && v !== null && v !== undefined);
    }
  }
  return data;
}

export function isObjectIdString(value: unknown): value is string {
  return typeof value === 'string' && Types.ObjectId.isValid(value);
}

export const MEMBER_ID_FIELDS = [
  'role',
  'additionalRoles',
  'scopedEventIds',
  'scopedProductIds',
  'branch',
  'district',
  'unit',
  'assignedDistricts',
  'additionalGroups',
  'spouse',
  'children',
  'parent',
] as const;
