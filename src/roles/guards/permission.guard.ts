import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PERMISSION_KEY, PERMISSIONS_KEY } from '../decorators/require-permission.decorator';
import { Role, RoleDocument } from '../schemas/role.schema';
import { Permission, PermissionDocument } from '../schemas/permission.schema';
import { getPermissionsForMembershipStatus } from '../constants/membership-permissions.constant';

interface CacheEntry {
  permissions: string[];
  expiry: number;
}

@Injectable()
export class PermissionGuard implements CanActivate {
  private permissionCache = new Map<string, CacheEntry>();
  private static readonly CACHE_TTL = 60_000;
  private static readonly MAX_CACHE_SIZE = 200;

  constructor(
    private reflector: Reflector,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    @InjectModel(Permission.name)
    private permissionModel: Model<PermissionDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermission = this.reflector.getAllAndOverride<string>(
      PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );

    const requiredPermissions = this.reflector.getAllAndOverride<
      string[] | { all: string[] }
    >(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermission && !requiredPermissions) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException('User not authenticated');
    }

    if (!user.role) {
      throw new ForbiddenException('User has no role assigned');
    }

    const userPermissions = await this.resolveUserPermissions(user);
    // Kept for the handler (e.g. to decide which campus the caller may use).
    request.userPermissions = userPermissions;

    if (requiredPermission) {
      if (this.hasPermission(userPermissions, requiredPermission)) {
        return true;
      }
      throw new ForbiddenException(
        `Permission '${requiredPermission}' is required`,
      );
    }

    if (requiredPermissions) {
      if (
        typeof requiredPermissions === 'object' &&
        'all' in requiredPermissions
      ) {
        const allRequired = requiredPermissions.all;
        const hasAllPermissions = allRequired.every((perm) =>
          this.hasPermission(userPermissions, perm),
        );

        if (hasAllPermissions) {
          return true;
        }
        throw new ForbiddenException(
          `All of the following permissions are required: ${allRequired.join(', ')}`,
        );
      }

      if (Array.isArray(requiredPermissions)) {
        const hasAnyPermission = requiredPermissions.some((perm) =>
          this.hasPermission(userPermissions, perm),
        );

        if (hasAnyPermission) {
          return true;
        }
        throw new ForbiddenException(
          `One of the following permissions is required: ${requiredPermissions.join(', ')}`,
        );
      }
    }

    throw new ForbiddenException('Insufficient permissions');
  }

  /** Every permission a signed-in member holds: primary role, extra roles and membership status. */
  protected async resolveUserPermissions(user: any): Promise<string[]> {
    if (!user?.role) return getPermissionsForMembershipStatus(user?.membershipStatus);

    const roleId = user.role._id || user.role;
    const primaryPermissions = await this.getCachedPermissions(roleId);

    const additionalPermissions: string[] = [];
    if (user.additionalRoles?.length > 0) {
      for (const addRole of user.additionalRoles) {
        try {
          const addRoleId = addRole._id || addRole;
          const perms = await this.getCachedPermissions(addRoleId);
          additionalPermissions.push(...perms);
        } catch {
          // Skip inactive or missing additional roles
        }
      }
    }

    const membershipPermissions = getPermissionsForMembershipStatus(user.membershipStatus);

    return [...new Set([...primaryPermissions, ...additionalPermissions, ...membershipPermissions])];

  }

  private async getCachedPermissions(
    roleId: string | Types.ObjectId,
  ): Promise<string[]> {
    const key = roleId.toString();
    const cached = this.permissionCache.get(key);
    if (cached && cached.expiry > Date.now()) {
      return cached.permissions;
    }

    const permissions = await this.getUserPermissions(roleId);

    if (this.permissionCache.size >= PermissionGuard.MAX_CACHE_SIZE) {
      const now = Date.now();
      for (const [k, v] of this.permissionCache) {
        if (v.expiry <= now) this.permissionCache.delete(k);
      }
      if (this.permissionCache.size >= PermissionGuard.MAX_CACHE_SIZE) {
        this.permissionCache.clear();
      }
    }

    this.permissionCache.set(key, {
      permissions,
      expiry: Date.now() + PermissionGuard.CACHE_TTL,
    });

    return permissions;
  }

  private async getUserPermissions(
    roleId: string | Types.ObjectId,
  ): Promise<string[]> {
    const objectId =
      typeof roleId === 'string' ? new Types.ObjectId(roleId) : roleId;

    const role = await this.roleModel
      .findOne({ _id: objectId, isActive: true })
      .select('permissions parentRole')
      .lean()
      .exec();

    if (!role) {
      throw new ForbiddenException('User role not found or inactive');
    }

    const allPermissions = new Set<string>();

    if (role.permissions && role.permissions.length > 0) {
      const permissionDocs = await this.permissionModel.find({
        _id: { $in: role.permissions },
        isActive: true,
      }).select('name').lean().limit(500);

      permissionDocs.forEach(perm => {
        allPermissions.add(perm.name);
      });
    }

    if (role.parentRole) {
      const parentRole = role.parentRole as any;
      if (parentRole.permissions) {
        for (const permission of parentRole.permissions) {
          if (permission.isActive) {
            allPermissions.add(permission.name);
          }
        }
      }
    }

    return Array.from(allPermissions);
  }

  private hasPermission(
    userPermissions: string[],
    requiredPermission: string,
  ): boolean {
    return userPermissions.includes(requiredPermission);
  }
}
