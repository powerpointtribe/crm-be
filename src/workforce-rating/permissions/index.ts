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
