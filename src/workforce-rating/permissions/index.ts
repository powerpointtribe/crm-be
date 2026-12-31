export enum WorkforceRatingPermission {
  VIEW = 'workforce-rating:view',
  RATE = 'workforce-rating:rate',
  /** Ratings beyond the groups you lead: the all-groups overview and any member's history. */
  VIEW_ALL = 'workforce-rating:view-all',
}

export const WorkforceRatingPermissionMetadata = {
  [WorkforceRatingPermission.VIEW]: {
    path: '/workforce-rating',
    method: 'GET',
    description: 'View workforce ratings',
  },
  [WorkforceRatingPermission.RATE]: {
    path: '/workforce-rating',
    method: 'POST',
    description: 'Submit workforce ratings for group members',
  },
  [WorkforceRatingPermission.VIEW_ALL]: {
    path: '/workforce-rating/admin/overview',
    method: 'GET',
    description: 'View ratings for every group and any member',
  },
};

/** Opens the My Group page (a leader's own group and the Apps tab). Held through a role (the LXL role carries it). */
export enum MyGroupPermission {
  VIEW = 'my-group:view',
}

export const MyGroupPermissionMetadata = {
  [MyGroupPermission.VIEW]: {
    path: '/workforce-rating/my-groups',
    method: 'GET',
    description: 'Open My Group',
  },
};
