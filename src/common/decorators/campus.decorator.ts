import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { idOf } from '../utils/object-id.util';

const VIEW_ALL_BRANCHES = 'branches:view-all';

/**
 * The campus a request applies to, as an id string.
 *
 * It is the campus the caller asked for (the admin app sends the campus picked
 * in the sidebar as `branchId`; some screens send `branch`), otherwise the
 * caller's own campus. Using another campus needs `branches:view-all`.
 *
 * Use this instead of `user.branch`: the signed-in user carries a populated
 * campus object, not an id.
 */
export function resolveCampus(request: any): string {
  const own = idOf(request?.user?.branch);
  const asked = [request?.query?.branch, request?.query?.branchId, request?.body?.branch]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .find((v) => v !== '');

  if (asked) {
    if (!Types.ObjectId.isValid(asked)) {
      throw new BadRequestException('branch must be a campus id');
    }
    if (asked !== own) {
      const permissions: string[] = request?.userPermissions || [];
      if (!permissions.includes(VIEW_ALL_BRANCHES)) {
        // Viewing: quietly show the caller's own campus, as the dashboard does.
        // Changing data in another campus is refused outright.
        if (request.method === 'GET' && own) return own;
        throw new ForbiddenException('You can only work with your own campus');
      }
    }
    return asked;
  }
  if (!own) throw new BadRequestException('Select a campus first');
  return own;
}

export const Campus = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  resolveCampus(ctx.switchToHttp().getRequest()),
);
