/**
 * Default system roles configuration
 *
 * SYSTEM ROLES (Built-in, cannot be deleted):
 * - Super Admin: Full system access with all permissions (*)
 * - Admin: Read-only access with all view permissions (view:*)
 *
 * CUSTOM ROLES (Should be created via API as needed):
 * - Senior Pastor, Campus Pastor, Finance Manager, Pastor, Director, LXL
 * - These are NOT system roles and should be created manually or via migration
 *
 * Note: Only Super Admin and Admin are system roles. All other roles should be
 * created as custom roles to allow for organizational flexibility.
 */

export interface DefaultRoleConfig {
  name: string;
  slug: string;
  displayName: string;
  description: string;
  level: number;
  isSystemRole: boolean;
  colorCode?: string;
  permissions: string[]; // Permission names. Special values: '*' = all, 'view:*' = all view permissions
  excludePermissions?: string[]; // Permission prefixes to exclude from wildcard expansion (e.g. 'finance:' excludes all finance except view)
  excludeExactPermissions?: string[]; // Exact permission names to exclude even if they pass the view filter
}

export const DEFAULT_ROLES: DefaultRoleConfig[] = [
  {
    name: 'Super Admin',
    slug: 'super-admin',
    displayName: 'Super Administrator',
    description:
      'Full system access with all permissions. Can manage all aspects of the system.',
    level: 100,
    isSystemRole: true,
    colorCode: '#EF4444',
    permissions: ['*'], // All permissions (will be handled specially in seeder)
    excludePermissions: ['finance:'], // Exclude non-view finance permissions; only scoped view permissions (e.g. view-my-requisitions) are kept
    excludeExactPermissions: ['finance:view-requisitions', 'finance:view-dashboard', 'finance:view-reports'], // Also exclude these broad-access view permissions
  },
  {
    name: 'Admin',
    slug: 'admin',
    displayName: 'Administrator',
    description:
      'Read-only administrator with view access to all system data. Cannot create, update, or delete.',
    level: 90,
    isSystemRole: true,
    colorCode: '#F59E0B',
    permissions: ['view:*'], // All view/read-only permissions (handled by seeder)
  },
  {
    name: 'Campus Administrator',
    slug: 'campus-administrator',
    displayName: 'Campus Administrator',
    description:
      'Administrator with view access to all system data plus edit rights for members, service reports, and first timers.',
    level: 85,
    isSystemRole: true,
    colorCode: '#3B82F6',
    permissions: [
      'view:*',
      // Members edit permissions
      'members:update',
      'members:update-own-profile',
      'members:update-status',
      'members:update-roles',
      'members:assign-district',
      'members:assign-unit',
      'members:assign-ministry',
      'members:update-spiritual-journey',
      // Service reports permissions
      'service-reports:create',
      'service-reports:submit',
      'service-reports:update',
      'service-reports:update-any',
      'service-reports:approve',
      'service-reports:reject',
      'service-reports:delete',
      // First timers edit permissions
      'first-timers:update',
      'first-timers:assign',
      'first-timers:update-follow-up',
      'first-timers:add-call-report',
      'first-timers:update-integration-stage',
    ],
  },
];

/**
 * DEPRECATED: Senior Pastor, Campus Pastor, and Finance Manager roles
 * have been removed from system roles.
 *
 * To create these as custom roles, use the API:
 *
 * POST /api/v1/roles
 * {
 *   "name": "Senior Pastor",
 *   "slug": "senior-pastor",
 *   "displayName": "Senior Pastor",
 *   "description": "Senior Pastor with view access to all data across all campuses. Can approve requisitions.",
 *   "level": 80,
 *   "isSystemRole": false,
 *   "colorCode": "#8B5CF6",
 *   "permissions": ["view:*", "finance:approve-requisition", "finance:reject-requisition"]
 * }
 *
 * See PRODUCTION_SETUP_GUIDE.md for complete instructions.
 */

/** Read-only permissions (view, export, preview, download). */
export function isViewPermissionName(permissionName: string): boolean {
  return [':view', ':export', '-view', '-export', ':view-', ':preview', ':download'].some(
    (pattern) => permissionName.includes(pattern),
  );
}

/**
 * Whether a role that holds "all permissions" ('*') should hold this one.
 * Its exclusions win: an excluded prefix keeps only its read-only permissions,
 * and an exactly excluded name is never held. This is the one rule for every
 * place that fills such a role (the seeder and the start-up sync), so a
 * restart can never hand back what the role was told not to have.
 */
export function wildcardRoleAllows(
  config: Pick<DefaultRoleConfig, 'excludePermissions' | 'excludeExactPermissions'>,
  permissionName: string,
): boolean {
  if ((config.excludeExactPermissions || []).includes(permissionName)) return false;
  const excluded = (config.excludePermissions || []).some((prefix) =>
    permissionName.startsWith(prefix),
  );
  return !excluded || isViewPermissionName(permissionName);
}

export const SUPER_ADMIN_ROLE = DEFAULT_ROLES.find((r) => r.slug === 'super-admin')!;
