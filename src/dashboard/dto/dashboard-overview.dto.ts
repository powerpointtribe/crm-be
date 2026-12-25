import { ApiProperty } from '@nestjs/swagger';

export class DashboardStatsDto {
  @ApiProperty({ description: 'Total number of members' })
  totalMembers: number;

  @ApiProperty({ description: 'Total number of active members' })
  activeMembers: number;

  @ApiProperty({ description: 'Total number of first-timers' })
  totalFirstTimers: number;

  @ApiProperty({ description: 'Total number of users in the system' })
  totalUsers: number;

  @ApiProperty({ description: 'Total number of groups/units' })
  totalGroups: number;

  @ApiProperty({ description: 'Total number of events' })
  totalEvents?: number;
}

export class RecentActivityDto {
  @ApiProperty({ description: 'Recent member registrations' })
  recentMembers: {
    count: number;
    percentage: number;
    trend: 'up' | 'down' | 'stable';
  };

  @ApiProperty({ description: 'Recent first-timer visits' })
  recentFirstTimers: {
    count: number;
    percentage: number;
    trend: 'up' | 'down' | 'stable';
  };

  @ApiProperty({ description: 'Recent group formations' })
  recentGroups: {
    count: number;
    percentage: number;
    trend: 'up' | 'down' | 'stable';
  };

  @ApiProperty({ description: 'Recent events created' })
  recentEvents?: {
    count: number;
    percentage: number;
    trend: 'up' | 'down' | 'stable';
  };
}

export class MembershipTrendsDto {
  @ApiProperty({ description: 'Monthly membership growth data' })
  monthlyGrowth: Array<{
    month: string;
    members: number;
    firstTimers: number;
  }>;

  @ApiProperty({ description: 'Age group distribution' })
  ageDistribution: Array<{
    ageGroup: string;
    count: number;
    percentage: number;
  }>;

  @ApiProperty({ description: 'Gender distribution' })
  genderDistribution: Array<{
    gender: string;
    count: number;
    percentage: number;
  }>;
}

export class UpcomingTasksDto {
  @ApiProperty({ description: 'Members requiring follow-up' })
  pendingFollowUps: Array<{
    id: string;
    name: string;
    type: 'member' | 'first-timer';
    daysOverdue: number;
    assignedTo?: string;
  }>;

  @ApiProperty({ description: 'Recent bulk operations' })
  recentBulkOperations: Array<{
    id: string;
    type: string;
    status: string;
    processedCount: number;
    totalCount: number;
    createdAt: Date;
  }>;
}

export class DateRangeDto {
  @ApiProperty({ description: 'Start date of the selected range' })
  startDate: Date;

  @ApiProperty({ description: 'End date of the selected range' })
  endDate: Date;
}

export class DashboardScopeDto {
  @ApiProperty({ description: 'Scope type: full (all data), module-limited (filtered by accessible modules), leadership-scoped (filtered by district/unit/ministry)' })
  type: 'full' | 'module-limited' | 'leadership-scoped';

  @ApiProperty({ description: 'List of accessible modules for this user' })
  accessibleModules: string[];

  @ApiProperty({ description: 'Whether the user is an admin with full access' })
  isAdmin: boolean;

  @ApiProperty({ description: 'User\'s highest role' })
  userRole: string;
}

export class DashboardOverviewDto {
  @ApiProperty({ description: 'General statistics' })
  stats: DashboardStatsDto;

  @ApiProperty({ description: 'Recent activity metrics' })
  recentActivity: RecentActivityDto;

  @ApiProperty({ description: 'Membership trends and analytics' })
  membershipTrends: MembershipTrendsDto;

  @ApiProperty({ description: 'Upcoming tasks and notifications' })
  upcomingTasks: UpcomingTasksDto;

  @ApiProperty({ description: 'Current user role for conditional rendering' })
  userRole: string;

  @ApiProperty({ description: 'Last updated timestamp' })
  lastUpdated: Date;

  @ApiProperty({ description: 'Date range used for the stats calculation' })
  dateRange?: DateRangeDto;

  @ApiProperty({ description: 'Dashboard scope information for filtering' })
  scope?: DashboardScopeDto;

  @ApiProperty({ description: 'List of modules the user has access to' })
  accessibleModules?: string[];
}
