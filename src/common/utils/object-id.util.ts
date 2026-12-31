import { BadRequestException } from '@nestjs/common';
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

/** A hex id string as an ObjectId for aggregation stages, which do not cast. */
export function toObjectId(value: unknown): Types.ObjectId {
  if (value instanceof Types.ObjectId) return value;
  const text = String(value);
  if (!Types.ObjectId.isValid(text)) {
    throw new BadRequestException(`"${text}" is not a valid id`);
  }
  return new Types.ObjectId(text);
}

/**
 * For updates: a blank id field means "clear it". Turns '' into null so the
 * field is emptied instead of the update being rejected.
 */
export function blankIdsToNull<T extends Record<string, any>>(
  data: T,
  fields: readonly string[],
): T {
  if (!data) return data;
  for (const field of fields) {
    if (typeof data[field] === 'string' && data[field].trim() === '') {
      (data as any)[field] = null;
    }
  }
  return data;
}

/**
 * The id of a reference that may be populated. The signed-in user carries
 * populated branch/district/unit/role objects, so `user.unit.toString()`
 * yields "[object Object]"; use this instead. Returns undefined when unset.
 */
export function idOf(ref: any): string | undefined {
  if (ref === null || ref === undefined) return undefined;
  const id = ref._id ?? ref;
  return id === null || id === undefined ? undefined : String(id);
}
