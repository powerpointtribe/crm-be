import { SUPER_ADMIN_ROLE, wildcardRoleAllows } from './default-roles.constant';

describe('Super Admin permissions', () => {
  const holds = (name: string) => wildcardRoleAllows(SUPER_ADMIN_ROLE, name);

  it('never holds the finance permissions that send approval and disbursement emails', () => {
    for (const name of [
      'finance:approve-requisition',
      'finance:reject-requisition',
      'finance:disburse',
      'finance:receive-disburse-confirmation',
      'finance:view-requisitions',
      'finance:view-dashboard',
      'finance:view-reports',
    ]) {
      expect(holds(name)).toBe(false);
    }
  });

  it('still holds everything else', () => {
    for (const name of ['members:create', 'my-group:view', 'store:manage-coupons', 'finance:view-my-requisitions']) {
      expect(holds(name)).toBe(true);
    }
  });
});
