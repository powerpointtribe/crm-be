import { MembershipStatus } from '../../common/enums/member-status.enum';
import { getPermissionsForMembershipStatus } from './membership-permissions.constant';

describe('membership permissions', () => {
  it('My Group opens for every LXL and above, and for nobody below', () => {
    const has = (s: MembershipStatus) =>
      getPermissionsForMembershipStatus(s).includes('my-group:view');
    for (const s of [
      MembershipStatus.LXL,
      MembershipStatus.DIRECTOR,
      MembershipStatus.PASTOR,
      MembershipStatus.CAMPUS_PASTOR,
      MembershipStatus.SENIOR_PASTOR,
    ]) {
      expect(has(s)).toBe(true);
    }
    for (const s of [
      MembershipStatus.MEMBER,
      MembershipStatus.DC,
      MembershipStatus.LEFT,
      MembershipStatus.RELOCATED,
    ]) {
      expect(has(s)).toBe(false);
    }
  });
});
