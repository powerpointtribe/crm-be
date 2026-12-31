export enum WorkforceRatingPermission {
  VIEW = 'workforce-rating:view',
  RATE = 'workforce-rating:rate',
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
};

/** Opens the My Group page (a leader's own group and the Apps tab). Every LXL holds it through their membership. */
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
