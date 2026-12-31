import { Connection, Model, Types } from 'mongoose';
import { openTestDb } from '../../test-utils/mongo-spec';
import { Member, MemberSchema } from './member.schema';
import { planRoleSync } from './status-role-sync';

describe('roles follow membership status', () => {
  let db: Awaited<ReturnType<typeof openTestDb>>;
  let connection: Connection;
  let members: Model<any>;
  const lxl = new Types.ObjectId();
  const director = new Types.ObjectId();
  const other = new Types.ObjectId();
  const lookalike = new Types.ObjectId();
  let n = 0;

  const make = (fields: Record<string, unknown>) =>
    members.collection
      .insertOne({
        firstName: 'T',
        lastName: 'M',
        email: `m${++n}@example.com`,
        additionalRoles: [],
        ...fields,
      })
      .then((r) => r.insertedId);
  const read = (id: unknown) => members.collection.findOne({ _id: id as any });
  const ids = (list: unknown[]) => (list || []).map(String);

  beforeAll(async () => {
    db = await openTestDb('status_role_sync');
    connection = db.connection;
    members = connection.model(Member.name, MemberSchema);
    await db.ready();
    await connection.collection('roles').insertMany([
      { _id: lxl, slug: 'lxl', membershipStatusTag: 'LXL', isActive: true },
      { _id: director, slug: 'director', membershipStatusTag: 'DIRECTOR', isActive: true },
      { _id: other, slug: 'finance-approver', isActive: true },
      // tagged LXL but not the LXL role itself: never given or taken
      { _id: lookalike, slug: 'unit-head', membershipStatusTag: 'LXL', isActive: true },
    ]);
  });

  afterAll(async () => {
    await db.close();
  });

  it('gives the role as main role to someone with none (findByIdAndUpdate)', async () => {
    const id = await make({ membershipStatus: 'DC' });
    await members.findByIdAndUpdate(id, { $set: { membershipStatus: 'LXL' } });
    const m = await read(id);
    expect(String(m!.role)).toBe(String(lxl));
    expect(m!.additionalRoles).toEqual([]);
  });

  it('gives it as an extra role to someone who has a main role (updateOne)', async () => {
    const id = await make({ membershipStatus: 'DC', role: other });
    await members.updateOne({ _id: id }, { membershipStatus: 'LXL' });
    const m = await read(id);
    expect(String(m!.role)).toBe(String(other));
    expect(ids(m!.additionalRoles)).toEqual([String(lxl)]);
  });

  it('moving up keeps the lower role', async () => {
    const id = await make({ membershipStatus: 'LXL', role: lxl });
    await members.updateOne({ _id: id }, { $set: { membershipStatus: 'DIRECTOR' } });
    const m = await read(id);
    expect(String(m!.role)).toBe(String(lxl));
    expect(ids(m!.additionalRoles)).toEqual([String(director)]);
  });

  it('stepping down removes the roles above, wherever they sit', async () => {
    const main = await make({ membershipStatus: 'LXL', role: lxl, additionalRoles: [other] });
    const extra = await make({
      membershipStatus: 'DIRECTOR',
      role: other,
      additionalRoles: [lxl, director, lookalike],
    });
    await members.updateMany(
      { _id: { $in: [main, extra] } },
      { $set: { membershipStatus: 'DC' } },
    );
    const a = await read(main);
    expect(a!.role).toBeNull();
    expect(ids(a!.additionalRoles)).toEqual([String(other)]);
    const b = await read(extra);
    expect(String(b!.role)).toBe(String(other));
    expect(ids(b!.additionalRoles)).toEqual([String(lookalike)]);
  });

  it('director stepping down to LXL keeps LXL only', async () => {
    const id = await make({
      membershipStatus: 'DIRECTOR',
      role: director,
      additionalRoles: [lxl],
    });
    await members.updateOne({ _id: id }, { $set: { membershipStatus: 'LXL' } });
    const m = await read(id);
    expect(String(m!.role)).toBe(String(lxl));
    expect(m!.additionalRoles).toEqual([]);
  });

  it('follows status set through save()', async () => {
    const id = await make({ membershipStatus: 'MEMBER', password: 'x', branch: new Types.ObjectId() });
    const doc = await members.findById(id);
    doc.membershipStatus = 'LXL';
    await doc.save();
    expect(String((await read(id))!.role)).toBe(String(lxl));
    const again = await members.findById(id);
    again.membershipStatus = 'LEFT';
    await again.save();
    expect((await read(id))!.role).toBeNull();
  });

  it('leaves roles alone when the status is not touched', async () => {
    const id = await make({ membershipStatus: 'DC', role: lxl });
    await members.updateOne({ _id: id }, { $set: { firstName: 'Changed' } });
    expect(String((await read(id))!.role)).toBe(String(lxl));
  });

  it('a status with no role changes nothing', () => {
    expect(
      planRoleSync({
        previous: 'MEMBER',
        next: 'DC',
        role: other,
        additionalRoles: [lxl],
        statusRoles: [{ _id: lxl, tag: 'LXL' }],
      }),
    ).toEqual({ pull: [] });
  });
});
