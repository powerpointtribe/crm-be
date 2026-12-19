import { Controller, Get, UseGuards, Query, Req } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewDto } from './dto/dashboard-overview.dto';
import {
  GrowthAnalyticsDto,
  RecentActivityAnalyticsDto,
  DemographicsDto,
} from './dto/analytics.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { DashboardPermission } from './permissions';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResponseUtil } from '../common/utils/response.util';
import { RoleUtils } from '../common/utils/role.utils';
import { RequestWithUserUnit } from '../common/middleware/user-unit.middleware';
import { UserPermissionsService } from '../roles/services/user-permissions.service';

@ApiTags('Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
    private readonly userPermissionsService: UserPermissionsService,
  ) {}

  /**
   * Get the effective branch ID for filtering.
   * Returns undefined if user can view all branches (no filtering needed).
   * Returns the user's branch ID if they are branch-scoped.
   */
  /**
   * Resolve all permission names granted to the user across their primary role
   * and any additional roles.
   */
  private async resolveAllPermissions(user: any): Promise<string[]> {
    const all: string[] = [];
    const roleId = user.role?._id || user.role;
    if (roleId) {
      try {
        const result = await this.userPermissionsService.getUserPermissions(roleId);
        all.push(...result.permissions);
      } catch {}
    }
    if (user.additionalRoles?.length > 0) {
      for (const addRole of user.additionalRoles) {
        const addRoleId = addRole._id || addRole;
        try {
          const addResult = await this.userPermissionsService.getUserPermissions(addRoleId);
          all.push(...addResult.permissions);
        } catch {}
      }
    }
    return [...new Set(all)];
  }

  /**
   * Accessible modules for dashboard stat-gating, derived from the user's actual
   * permissions (role + additional roles) rather than membershipStatus. Each
   * permission is "module:action", so the module prefix indicates access — this
   * keeps the dashboard counts consistent with what the user actually sees in
   * each module (e.g. an LXL-role member who can view events gets event stats).
   */
  private async resolveAccessibleModules(
    user: any,
    fallbackUnit?: any,
  ): Promise<string[]> {
    const allPermissions = await this.resolveAllPermissions(user);
    const modules = new Set<string>();
    for (const perm of allPermissions) {
      const moduleName = perm.split(':')[0];
      if (moduleName) modules.add(moduleName);
    }
    if (modules.size === 0) {
      // Safety net: fall back to role/membership-based modules.
      return RoleUtils.getAccessibleModules(user, fallbackUnit).map((m) =>
        m.toString(),
      );
    }
    return Array.from(modules);
  }

  private async getUserBranchId(user: any): Promise<string | undefined> {
    const allPermissions = await this.resolveAllPermissions(user);
    if (allPermissions.includes('branches:view-all')) {
      return undefined; // Can see all branches
    }
    const branchId = user.branch?._id || user.branch;
    return branchId?.toString();
  }

  private async resolveLeadershipScopeMemberIds(user: any): Promise<string[] | undefined> {
    const slug = user.role?.slug;
    if (slug === 'district-pastor' && user.district) {
      const districtId = (user.district._id || user.district).toString();
      return this.dashboardService.getMemberIdsByGroup(districtId, 'district');
    }
    if ((slug === 'gia-lead' || slug === 'hobz-lead') && user.unit) {
      const unitId = (user.unit._id || user.unit).toString();
      return this.dashboardService.getMemberIdsByGroup(unitId, 'unit');
    }
    if (slug === 'ministry-director') {
      const ministry = await this.dashboardService.findMinistryByDirector(user._id.toString());
      if (ministry) return this.dashboardService.getMemberIdsByGroup(ministry._id.toString(), 'ministry');
    }
    return undefined;
  }

  @Get('modules')
  @RequirePermission(DashboardPermission.VIEW_MODULES)
  @ApiOperation({ summary: 'Get accessible modules for current user' })
  getAccessibleModules(
    @CurrentUser() user: any,
    @Req() req: RequestWithUserUnit,
  ) {
    const accessibleModules = RoleUtils.getAccessibleModules(
      user,
      req.userUnit,
    );
    return ResponseUtil.success(
      {
        modules: accessibleModules,
        userRole: RoleUtils.getHighestRole(user),
        isUnitLeader: !!user.leaderOfUnit,
        unitType: req.userUnit?.type || null,
      },
      'Accessible modules retrieved successfully',
    );
  }

  @Get('overview')
  @RequirePermission(DashboardPermission.VIEW_OVERVIEW)
  @ApiOperation({
    summary: 'Get dashboard overview with metrics and analytics',
  })
  @ApiQuery({
    name: 'startDate',
    required: false,
    type: String,
    description: 'Start date for stats (ISO format). Defaults to 3 months ago.',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: 'End date for stats (ISO format). Defaults to now.',
  })
  @ApiQuery({
    name: 'scoped',
    required: false,
    type: Boolean,
    description: 'If true, returns scoped data based on user accessible modules.',
  })
  async getDashboardOverview(
    @CurrentUser() user: any,
    @Req() req: RequestWithUserUnit,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('scoped') scoped?: string,
    @Query('branchId') selectedBranchId?: string,
  ) {
    const useScoped = scoped === 'true';
    const highestRole = RoleUtils.getHighestRole(user);
    const isAdmin = user.systemRoles?.includes('admin') || user.roles?.includes('admin');

    // If user selected a branch AND has view-all permission, use selected branch
    // Otherwise fall back to user's own branch scope
    const userBranchId = await this.getUserBranchId(user);
    const branchId = userBranchId === undefined && selectedBranchId
      ? selectedBranchId  // Admin selected a specific branch
      : userBranchId;     // Non-admin: use their own branch

    if (useScoped) {
      // Derive accessible modules from the user's actual permissions (role +
      // additional roles), so dashboard counts match what they can view.
      const accessibleModules =
        user.accessibleModules ||
        (await this.resolveAccessibleModules(user, req.userUnit));

      const scopeMemberIds = await this.resolveLeadershipScopeMemberIds(user);

      const overview = await this.dashboardService.getScopedDashboardOverview(
        user.sub,
        highestRole,
        accessibleModules,
        isAdmin,
        startDate,
        endDate,
        branchId,
        scopeMemberIds,
      );

      return ResponseUtil.success(
        overview,
        'Scoped dashboard overview retrieved successfully',
      );
    }

    // Default: return full overview (branch-filtered if user is branch-scoped)
    const overview = await this.dashboardService.getDashboardOverview(
      user.sub,
      user.roles,
      startDate,
      endDate,
      branchId,
    );

    return ResponseUtil.success(
      overview,
      'Dashboard overview retrieved successfully',
    );
  }

  @Get('first-timers')
  @RequirePermission(DashboardPermission.VIEW_FIRST_TIMERS_DASHBOARD)
  @ApiOperation({ summary: 'Get first timers data and analytics' })
  async getFirstTimers(@CurrentUser() user: any) {
    return ResponseUtil.success(
      {
        message:
          'First timers data - accessible to GIA unit heads, pastors, and admin',
      },
      'First timers data retrieved successfully',
    );
  }

  @Get('members')
  @RequirePermission(DashboardPermission.VIEW_MEMBERS_DASHBOARD)
  @ApiOperation({ summary: 'Get members data' })
  async getMembers(@CurrentUser() user: any) {
    return ResponseUtil.success(
      {
        message:
          'Members data - accessible to all unit heads, directors, pastors',
      },
      'Members data retrieved successfully',
    );
  }

  @Get('finances')
  @RequirePermission(DashboardPermission.VIEW_FINANCES_DASHBOARD)
  @ApiOperation({ summary: 'Get financial data' })
  async getFinances(@CurrentUser() user: any) {
    return ResponseUtil.success(
      { message: 'Financial data - accessible to pastors and admin only' },
      'Financial data retrieved successfully',
    );
  }

  @Get('settings')
  @RequirePermission(DashboardPermission.VIEW_SETTINGS_DASHBOARD)
  @ApiOperation({ summary: 'Get system settings' })
  async getSystemSettings(@CurrentUser() user: any) {
    return ResponseUtil.success(
      { message: 'System settings - admin only' },
      'System settings retrieved successfully',
    );
  }

  @Get('stats')
  @RequirePermission(DashboardPermission.VIEW_STATS)
  @ApiOperation({ summary: 'Get detailed statistics (admin only)' })
  @ApiQuery({
    name: 'period',
    required: false,
    enum: ['week', 'month', 'quarter', 'year'],
    description: 'Time period for statistics',
  })
  @ApiResponse({
    status: 200,
    description: 'Statistics retrieved successfully',
  })
  async getDetailedStats(
    @CurrentUser() user: any,
    @Query('period') period: 'week' | 'month' | 'quarter' | 'year' = 'month',
  ) {
    // This endpoint can be extended for more detailed statistics
    const overview = await this.dashboardService.getDashboardOverview(
      user.sub,
      user.roles,
    );

    return ResponseUtil.success(
      {
        period,
        stats: overview.stats,
        trends: overview.membershipTrends,
        activity: overview.recentActivity,
      },
      `${period} statistics retrieved successfully`,
    );
  }

  @Get('activity')
  @RequirePermission(DashboardPermission.VIEW_ACTIVITY_FEED)
  @ApiOperation({ summary: 'Get recent activity feed' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Number of activities to retrieve (default: 20)',
  })
  @ApiResponse({
    status: 200,
    description: 'Activity feed retrieved successfully',
  })
  async getActivityFeed(
    @CurrentUser() user: any,
    @Query('limit') limit: number = 20,
  ) {
    const overview = await this.dashboardService.getDashboardOverview(
      user.sub,
      user.roles,
    );

    return ResponseUtil.success(
      {
        activities: overview.upcomingTasks,
        recentActivity: overview.recentActivity,
        limit,
      },
      'Activity feed retrieved successfully',
    );
  }

  @Get('tasks')
  @RequirePermission(DashboardPermission.VIEW_PENDING_TASKS)
  @ApiOperation({ summary: 'Get pending tasks and notifications' })
  @ApiResponse({
    status: 200,
    description: 'Tasks retrieved successfully',
  })
  async getPendingTasks(@CurrentUser() user: any) {
    const branchId = await this.getUserBranchId(user);
    const overview = await this.dashboardService.getDashboardOverview(
      user.sub,
      user.roles,
      undefined,
      undefined,
      branchId,
    );

    return ResponseUtil.success(
      overview.upcomingTasks,
      'Pending tasks retrieved successfully',
    );
  }

  @Get('quick-stats')
  @RequirePermission(DashboardPermission.VIEW_QUICK_STATS)
  @ApiOperation({ summary: 'Get quick stats for header/sidebar display' })
  @ApiResponse({
    status: 200,
    description: 'Quick stats retrieved successfully',
  })
  async getQuickStats(
    @CurrentUser() user: any,
    @Query('branchId') selectedBranchId?: string,
  ) {
    const userBranchId = await this.getUserBranchId(user);
    const branchId = userBranchId === undefined && selectedBranchId
      ? selectedBranchId
      : userBranchId;
    const overview = await this.dashboardService.getDashboardOverview(
      user.sub,
      user.roles,
      undefined,
      undefined,
      branchId,
    );

    return ResponseUtil.success(
      {
        totalMembers: overview.stats.totalMembers,
        totalFirstTimers: overview.stats.totalFirstTimers,
        pendingFollowUps: overview.upcomingTasks.pendingFollowUps.length,
        userRole: user.role,
      },
      'Quick stats retrieved successfully',
    );
  }

  @Get('growth-analytics')
  @RequirePermission(DashboardPermission.VIEW_GROWTH_ANALYTICS)
  @ApiOperation({
    summary: 'Get growth analytics and trends data',
    description:
      'Returns comprehensive growth analytics including member, first-timer, and group growth metrics with historical data',
  })
  @ApiQuery({
    name: 'period',
    required: false,
    enum: ['week', 'month', 'quarter', 'year'],
    description: 'Time period for analytics analysis',
  })
  @ApiResponse({
    status: 200,
    description: 'Growth analytics retrieved successfully',
    type: GrowthAnalyticsDto,
  })
  async getGrowthAnalytics(
    @CurrentUser() user: any,
    @Query('period') period: 'week' | 'month' | 'quarter' | 'year' = 'month',
    @Query('branchId') selectedBranchId?: string,
  ) {
    const userBranchId = await this.getUserBranchId(user);
    const branchId = userBranchId === undefined && selectedBranchId
      ? selectedBranchId
      : userBranchId;
    const analytics = await this.dashboardService.getGrowthAnalytics(period, branchId);

    return ResponseUtil.success(
      analytics,
      `Growth analytics for ${period} retrieved successfully`,
    );
  }

  @Get('recent-activity')
  @RequirePermission(DashboardPermission.VIEW_RECENT_ACTIVITY)
  @ApiOperation({
    summary: 'Get recent activity analytics',
    description:
      'Returns detailed recent activity analytics including activity trends, most active users, and activity summaries',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Number of activities to retrieve (default: 50)',
  })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Number of days to analyze (default: 7)',
  })
  @ApiResponse({
    status: 200,
    description: 'Recent activity analytics retrieved successfully',
    type: RecentActivityAnalyticsDto,
  })
  async getRecentActivity(
    @CurrentUser() user: any,
    @Query('limit') limit: number = 50,
    @Query('days') days: number = 7,
    @Query('branchId') selectedBranchId?: string,
  ) {
    const userBranchId = await this.getUserBranchId(user);
    const branchId = userBranchId === undefined && selectedBranchId
      ? selectedBranchId
      : userBranchId;
    const analytics = await this.dashboardService.getRecentActivityAnalytics(
      limit,
      days,
      branchId,
    );

    return ResponseUtil.success(
      analytics,
      'Recent activity analytics retrieved successfully',
    );
  }

  @Get('demographics')
  @RequirePermission(DashboardPermission.VIEW_DEMOGRAPHICS)
  @ApiOperation({
    summary: 'Get member demographics analytics',
    description:
      'Returns comprehensive demographic analysis including age, gender, marital status, and geographic distributions',
  })
  @ApiResponse({
    status: 200,
    description: 'Demographics analytics retrieved successfully',
    type: DemographicsDto,
  })
  async getDemographics(
    @CurrentUser() user: any,
    @Query('branchId') selectedBranchId?: string,
  ) {
    const userBranchId = await this.getUserBranchId(user);
    const branchId = userBranchId === undefined && selectedBranchId
      ? selectedBranchId
      : userBranchId;
    const demographics = await this.dashboardService.getDemographicsAnalytics(branchId);

    return ResponseUtil.success(
      demographics,
      'Demographics analytics retrieved successfully',
    );
  }
}
