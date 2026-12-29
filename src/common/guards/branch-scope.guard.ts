import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { PermissionGuard } from '../../roles/guards/permission.guard';
import { Role, RoleDocument } from '../../roles/schemas/role.schema';
import {
  Permission,
  PermissionDocument,
} from '../../roles/schemas/permission.schema';

export const BRANCH_SCOPE_KEY = 'branchScopeModel';
const VIEW_ALL_BRANCHES = 'branches:view-all';

/**
 * Marks a controller (or route) whose `:id` parameter is a record of the given
 * model. BranchScopeGuard then refuses records that belong to another campus.
 */
export const BranchScope = (modelName: string) =>
  SetMetadata(BRANCH_SCOPE_KEY, modelName);

const idOf = (value: any): string =>
  value ? String(value._id ?? value) : '';

/**
 * List endpoints are already limited to the caller's campus. This guard applies
 * the same rule when a record is opened, changed or deleted by its ID.
 *
 * Allowed: staff with `branches:view-all`, records of the caller's own campus,
 * records with no campus, church-wide events, and records the caller personally
 * owns (their own profile, their own requisition, events they organise or serve on).
 */
@Injectable()
export class BranchScopeGuard extends PermissionGuard {
  private readonly scopeLogger = new Logger(BranchScopeGuard.name);

  constructor(
    private readonly scopeReflector: Reflector,
    @InjectModel(Role.name) roleModel: Model<RoleDocument>,
    @InjectModel(Permission.name) permissionModel: Model<PermissionDocument>,
    @InjectConnection() private readonly connection: Connection,
  ) {
    super(scopeReflector, roleModel, permissionModel);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const modelName = this.scopeReflector.getAllAndOverride<string>(
      BRANCH_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!modelName) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    // Public routes carry no user; they have their own rules.
    if (!user?._id) return true;

    const id = request.params?.id;
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) return true;

    const userBranch = idOf(user.branch);
    let canViewAll: boolean | undefined;
    const viewAll = async () => {
      if (canViewAll === undefined) {
        const permissions = await this.resolveUserPermissions(user);
        canViewAll = permissions.includes(VIEW_ALL_BRANCHES);
      }
      return canViewAll;
    };

    let record: any = null;
    try {
      record = await this.connection
        .model(modelName)
        .findById(id)
        .select('branch isGlobal requestor organizer committee.member')
        .lean()
        .exec();
    } catch (error) {
      this.scopeLogger.warn(`Branch scope lookup failed for ${modelName}: ${error.message}`);
      return true;
    }

    // Not a record of this model (or missing): the handler decides.
    if (!record || !record.branch) return true;
    if (idOf(record.branch) === userBranch) return true;
    if (record.isGlobal === true) return true;

    const userId = idOf(user);
    const owns =
      idOf(record) === userId ||
      idOf(record.requestor) === userId ||
      idOf(record.organizer) === userId ||
      (Array.isArray(record.committee) &&
        record.committee.some((c: any) => idOf(c?.member) === userId));
    if (owns) return true;

    if (await viewAll()) return true;

    throw new ForbiddenException('This record belongs to another campus');
  }
}
