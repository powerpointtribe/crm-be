import { Schema, Types } from 'mongoose';
import { MembershipStatus } from '../../common/enums/member-status.enum';

/**
 * Access is by role, never by status. So a member's roles have to follow
 * their status wherever the status is written: called into LXL → given the
 * LXL role; no longer LXL → the LXL role is taken away.
 *
 * This lives on the schema, not in a service, so that every write is covered
 * (member edits, group leadership changes, imports) and no caller can forget.
 *
 * The role for a status is the active role tagged with it whose slug is the
 * status itself ("lxl", "campus-pastor"). A status with no such role changes
 * nothing.
 */

const LADDER: string[] = [
  MembershipStatus.MEMBER,
  MembershipStatus.DC,
  MembershipStatus.LXL,
  MembershipStatus.DIRECTOR,
  MembershipStatus.PASTOR,
  MembershipStatus.CAMPUS_PASTOR,
  MembershipStatus.SENIOR_PASTOR,
];

/** Position on the ladder; LEFT, RELOCATED and unknown sit below everything. */
const rank = (status?: string | null): number =>
  status ? LADDER.indexOf(status) : -1;

export const slugForStatus = (status: string): string =>
  status.toLowerCase().replace(/_/g, '-');

export interface StatusRole {
  _id: Types.ObjectId;
  tag: string;
}

export interface RolePlan {
  /** New main role; undefined = leave it alone. */
  role?: Types.ObjectId | null;
  pull: Types.ObjectId[];
  add?: Types.ObjectId;
}

const same = (a: unknown, b: unknown) => !!a && !!b && String(a) === String(b);

/**
 * Works out what to change on a member whose status moved from `previous` to
 * `next`. Moving up keeps what they had and adds the new role. Moving down
 * removes the roles of every status above the new one.
 */
export function planRoleSync(input: {
  previous?: string | null;
  next?: string | null;
  role?: unknown;
  additionalRoles?: unknown[];
  statusRoles: StatusRole[];
}): RolePlan {
  const { previous, next, statusRoles } = input;
  const extras = input.additionalRoles || [];
  const nextRank = rank(next);
  const steppedDown = previous != null && rank(previous) > nextRank;
  const remove = steppedDown
    ? statusRoles.filter((r) => rank(r.tag) > nextRank)
    : [];
  const target = statusRoles.find((r) => r.tag === next);
  const plan: RolePlan = { pull: [] };

  let main = input.role ?? null;
  if (main && remove.some((r) => same(r._id, main))) {
    main = target?._id ?? null;
    plan.role = main as Types.ObjectId | null;
  } else if (!main && target) {
    main = target._id;
    plan.role = target._id;
  }

  for (const r of remove) {
    if (extras.some((e) => same(e, r._id))) plan.pull.push(r._id);
  }
  if (target) {
    const held = extras.some((e) => same(e, target._id));
    if (same(main, target._id)) {
      if (held) plan.pull.push(target._id);
    } else if (!held) {
      plan.add = target._id;
    }
  }
  return plan;
}

type Before = { _id: Types.ObjectId; membershipStatus?: string | null };

async function loadStatusRoles(model: any): Promise<StatusRole[]> {
  const roles = await model.db
    .collection('roles')
    .find(
      { isActive: true, membershipStatusTag: { $type: 'string' } },
      { projection: { slug: 1, membershipStatusTag: 1 } },
    )
    .toArray();
  return roles
    .filter((r: any) => r.slug === slugForStatus(r.membershipStatusTag))
    .map((r: any) => ({ _id: r._id, tag: r.membershipStatusTag }));
}

/** Applies the plan for each member. Native writes, so no hook runs again. */
async function syncMembers(model: any, before: Before[]): Promise<void> {
  if (!before.length) return;
  const statusRoles = await loadStatusRoles(model);
  if (!statusRoles.length) return;
  const members = model.collection;
  for (const b of before) {
    const now = await members.findOne(
      { _id: b._id },
      { projection: { membershipStatus: 1, role: 1, additionalRoles: 1 } },
    );
    if (!now || now.membershipStatus === b.membershipStatus) continue;
    const plan = planRoleSync({
      previous: b.membershipStatus,
      next: now.membershipStatus,
      role: now.role,
      additionalRoles: now.additionalRoles,
      statusRoles,
    });
    if (plan.role !== undefined) {
      await members.updateOne({ _id: b._id }, { $set: { role: plan.role } });
    }
    if (plan.pull.length) {
      await members.updateOne(
        { _id: b._id },
        { $pull: { additionalRoles: { $in: plan.pull } } },
      );
    }
    if (plan.add) {
      await members.updateOne(
        { _id: b._id },
        { $addToSet: { additionalRoles: plan.add } },
      );
    }
  }
}

const warn = (err: unknown) =>
  // A failed sync must never fail the write that caused it.
  console.error('[status-role-sync] could not sync roles to status', err);

const setsStatus = (update: any): boolean =>
  !!update &&
  !Array.isArray(update) &&
  (update.membershipStatus !== undefined ||
    update.$set?.membershipStatus !== undefined);

export function attachStatusRoleSync(schema: Schema): void {
  const queryOps = ['updateOne', 'updateMany', 'findOneAndUpdate'] as const;

  schema.pre(queryOps as any, async function (this: any) {
    try {
      if (!setsStatus(this.getUpdate())) return;
      this.$statusBefore = await this.model
        .find(this.getFilter(), '_id membershipStatus')
        .lean();
    } catch (err) {
      warn(err);
    }
  });

  schema.post(queryOps as any, async function (this: any) {
    try {
      if (this.$statusBefore?.length) {
        await syncMembers(this.model, this.$statusBefore);
      }
    } catch (err) {
      warn(err);
    }
  });

  schema.pre('save', async function (this: any) {
    try {
      if (this.isNew) {
        this.$locals.statusBefore = { _id: this._id, membershipStatus: null };
      } else if (this.isModified('membershipStatus')) {
        const old = await this.constructor.collection.findOne(
          { _id: this._id },
          { projection: { membershipStatus: 1 } },
        );
        this.$locals.statusBefore = {
          _id: this._id,
          membershipStatus: old?.membershipStatus ?? null,
        };
      }
    } catch (err) {
      warn(err);
    }
  });

  schema.post('save', async function (this: any) {
    try {
      const before = this.$locals.statusBefore;
      this.$locals.statusBefore = undefined;
      if (before) await syncMembers(this.constructor, [before]);
    } catch (err) {
      warn(err);
    }
  });

  schema.post('insertMany', async function (this: any, docs: any[]) {
    try {
      await syncMembers(
        this,
        (docs || []).map((d) => ({ _id: d._id, membershipStatus: null })),
      );
    } catch (err) {
      warn(err);
    }
  });
}
