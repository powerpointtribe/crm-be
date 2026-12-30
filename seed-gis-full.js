#!/usr/bin/env node
/**
 * GIS Full Test Database Seeder
 * Creates gis_test_data DB with 7 tester accounts, 50 first-timers, and full structure.
 * Usage: node seed-gis-full.js          # seed
 *        node seed-gis-full.js --drop   # drop entire DB
 */
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');

const SRC_URI = process.env.MONGODB_URI;
if (!SRC_URI) {
  console.error('Set MONGODB_URI to the source cluster before running this seeder.');
  process.exit(1);
}
const SRC_DB = 'church_management_system';
const TGT_DB = 'gis_test_data';
// Nobody signs in to the preview with a password (testers switch in from the live CRM),
// so every run sets a random one that is never shown.
const PASSWORD = require('crypto').randomBytes(24).toString('hex');

// ──────────── helpers ────────────
const oid = () => new ObjectId();
const days = n => n * 86400000;
const ago = n => new Date(Date.now() - days(n));
const future = n => new Date(Date.now() + days(n));

function getMostRecentSunday() {
  const d = new Date();
  d.setHours(10, 0, 0, 0);
  const day = d.getDay();
  d.setDate(d.getDate() - (day === 0 ? 0 : day));
  return d;
}

// ──────────── structure IDs ────────────
const branchId = oid(); // Anthony (main campus)

// Districts (geographical)
const distEden = oid();
const distBethel = oid();
const distZion = oid();
const distGoshen = oid();
const distSmoove = oid();

// Units (functional, under ministries)
const unitGIA = oid();       // under Discipleship
const unitHOBz = oid();      // under Discipleship
const unitBeckoners = oid(); // under Worship
const unitLDI = oid();       // under Missions

// Ministry groups (directorate level)
const ministryDiscipleship = oid();
const ministryWorship = oid();
const ministryMissions = oid();

// Role IDs
const roleSuperAdmin = oid();
const roleGIALead = oid();
const roleHOBzLead = oid();
const roleAdmin = oid();
const roleAdminOfficer = oid();
const roleMinistryDirector = oid();
const roleDistrictPastor = oid();
const roleMember = oid();

// Tester member IDs
const idThankGod = oid();     // Super Admin
const idComfort = oid();      // GIA Lead
const idAfolake = oid();      // HOBz Lead
const idEmmanuella = oid();   // Admin
const idJola = oid();         // Ministry Director - Discipleship
const idBlessing = oid();     // Ministry Director - Missions
const idPastorAyo = oid();    // District Pastor

async function main() {
  const client = new MongoClient(SRC_URI);
  await client.connect();

  if (process.argv.includes('--drop')) {
    console.log('Dropping gis_test_data...');
    await client.db(TGT_DB).dropDatabase();
    console.log('Done.');
    await client.close();
    return;
  }

  const src = client.db(SRC_DB);
  const db = client.db(TGT_DB);

  console.log('=== GIS Full Test Database Seeder ===\n');

  // ── 1. Copy permissions from prod ──
  console.log('1. Copying permissions...');
  const perms = await src.collection('permissions').find().toArray();
  if (perms.length) {
    await db.collection('permissions').deleteMany({});
    await db.collection('permissions').insertMany(perms);
  }
  // Ensure members:manage-profile-submissions permission exists (super admin only)
  const profileSubPerm = perms.find(p => p.name === 'members:manage-profile-submissions');
  if (!profileSubPerm) {
    const newPerm = { _id: oid(), name: 'members:manage-profile-submissions', module: 'members', description: 'Manage profile submissions (view, approve, dismiss)', createdAt: new Date(), updatedAt: new Date() };
    await db.collection('permissions').insertOne(newPerm);
    perms.push(newPerm);
    console.log(`   ${perms.length} permissions (1 added: members:manage-profile-submissions)`);
  } else {
    console.log(`   ${perms.length} permissions copied`);
  }

  // Get permission IDs for role assignments
  const permMap = {};
  perms.forEach(p => { permMap[p.name] = p._id; });

  // ── 2. Create roles ──
  console.log('2. Creating roles...');

  // GIS permissions list
  const gisPerms = [
    'gis:view-dashboard', 'gis:view-district', 'gis:view-directorate',
    'gis:view-unit', 'gis:view-member-journey', 'gis:view-trends'
  ].map(n => permMap[n]).filter(Boolean);

  // Build permission sets for each role
  const viewPerms = perms.filter(p =>
    p.name.includes(':view') || p.name.includes(':export') ||
    p.name.includes(':preview') || p.name.includes(':download') ||
    p.name.includes('auth:') || p.name.includes('system:') ||
    p.name.includes('portal:') || p.name.includes('dashboard:')
  ).map(p => p._id);

  // Super Admin gets everything
  const allPermIds = perms.map(p => p._id);

  // GIA Lead: first-timers CRUD + members view/create + groups view + attendance + workforce-rating + GIS
  // Finance permissions for all LXL roles (raise + view own requisitions)
  const lxlFinancePerms = ['finance:raise-requisition', 'finance:create-requisition', 'finance:view-my-requisitions', 'finance:view-requisition-details'];

  const giaPerms = perms.filter(p =>
    p.name.startsWith('first-timers:') ||
    p.name.startsWith('members:view') || p.name === 'members:create' ||
    p.name.startsWith('members:update') || p.name === 'members:assign-district' ||
    p.name === 'members:assign-unit' ||
    p.name.startsWith('groups:view') ||
    p.name.startsWith('attendance:') ||
    p.name.startsWith('workforce-rating:') ||
    p.name.startsWith('gis:') ||
    lxlFinancePerms.includes(p.name) ||
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name.startsWith('dashboard:view') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  // HOBz Lead: workers-training CRUD + members view + groups view + attendance + workforce-rating + GIS + requisitions
  const hobzPerms = perms.filter(p =>
    p.name.startsWith('workers-training:') ||
    p.name.startsWith('members:view') ||
    p.name.startsWith('groups:view') ||
    p.name.startsWith('attendance:') ||
    p.name.startsWith('workforce-rating:') ||
    p.name.startsWith('gis:') ||
    lxlFinancePerms.includes(p.name) ||
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name.startsWith('dashboard:view') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  // Admin Officer: view-only across everything + attendance:record + GIS all
  const adminOfficerPerms = perms.filter(p =>
    p.name.includes(':view') || p.name.includes(':export') ||
    p.name === 'attendance:record' || p.name === 'attendance:bulk-record' ||
    p.name.startsWith('gis:') ||
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name.startsWith('dashboard:') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  // Ministry Director: read-only + GIS directorate/unit/dashboard/member-journey/trends + requisitions
  const directorBypassPerms = ['members:view-all'];
  const directorPerms = perms.filter(p =>
    (p.name.startsWith('members:view') && !directorBypassPerms.includes(p.name)) ||
    p.name.startsWith('groups:view') ||
    p.name.startsWith('attendance:view') ||
    p.name.startsWith('workforce-rating:view') ||
    p.name.startsWith('gis:') ||
    lxlFinancePerms.includes(p.name) ||
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name.startsWith('dashboard:view') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  // District Pastor: members VIEW only + GIS + dashboard + requisitions (scoped to their district)
  const pastorBypassPerms = ['members:view-all', 'members:create', 'members:update', 'members:bulk-import', 'members:delete', 'members:soft-delete', 'members:restore', 'members:update-roles', 'members:assign-district', 'members:assign-unit', 'members:manage-profile-submissions'];
  const pastorPerms = perms.filter(p =>
    (p.name.startsWith('members:') && !pastorBypassPerms.includes(p.name)) ||
    p.name.startsWith('gis:') ||
    p.name.startsWith('dashboard:') ||
    lxlFinancePerms.includes(p.name) ||
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  // Member role: basic
  const memberPerms = perms.filter(p =>
    p.name.startsWith('auth:') || p.name.startsWith('system:') ||
    p.name === 'members:view-own-profile' || p.name === 'members:update-own-profile' ||
    p.name.startsWith('portal:') ||
    p.name.startsWith('notifications:get') || p.name.startsWith('notifications:dismiss')
  ).map(p => p._id);

  const roles = [
    { _id: roleSuperAdmin, name: 'Super Admin', slug: 'super-admin', displayName: 'Super Administrator', description: 'Full system access', level: 100, permissions: allPermIds, isDefault: true, isSystem: true, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleAdmin, name: 'Admin', slug: 'admin', displayName: 'Administrator', description: 'Full administrative access', level: 90, permissions: allPermIds, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleGIALead, name: 'GIA Lead', slug: 'gia-lead', displayName: 'GIA Lead (Unit Leader)', description: 'GIA unit leader — first-timer pipeline + unit GIS', level: 40, permissions: giaPerms, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleHOBzLead, name: 'HOBz Lead', slug: 'hobz-lead', displayName: 'HOBz Lead (Unit Leader)', description: 'HOBz unit leader — cohort pipeline + unit GIS', level: 40, permissions: hobzPerms, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleAdminOfficer, name: 'Admin Officer', slug: 'admin-officer', displayName: 'Admin Officer', description: 'Read-only across all modules + leader attendance', level: 50, permissions: adminOfficerPerms, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleMinistryDirector, name: 'Ministry Director', slug: 'ministry-director', displayName: 'Ministry Director', description: 'Read-only + directorate GIS view', level: 60, permissions: directorPerms, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleDistrictPastor, name: 'District Pastor', slug: 'district-pastor', displayName: 'District Pastor', description: 'Members + GIS + Dashboard scoped to their district', level: 70, permissions: pastorPerms, isDefault: false, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    { _id: roleMember, name: 'Member', slug: 'member', displayName: 'Member', description: 'Basic member access', level: 10, permissions: memberPerms, isDefault: true, isSystem: false, isActive: true, createdAt: new Date(), updatedAt: new Date() },
  ];

  await db.collection('roles').drop().catch(() => {});
  await db.collection('roles').insertMany(roles);
  console.log(`   ${roles.length} roles created`);
  roles.forEach(r => console.log(`     ${r.name}: ${r.permissions.length} permissions`));

  // ── 3. Create branch ──
  console.log('3. Creating branch...');
  await db.collection('branches').deleteMany({});
  await db.collection('branches').insertMany([
    { _id: branchId, name: 'Anthony', address: 'Anthony, Lagos', isActive: true, slug: 'anthony', createdAt: new Date(), updatedAt: new Date() },
  ]);
  console.log('   1 branch: Anthony');

  // ── 4. Create groups (districts + units + ministries) ──
  console.log('4. Creating groups...');
  await db.collection('groups').deleteMany({});
  const groups = [
    // Districts
    { _id: distEden, name: 'Eden', type: 'district', branch: branchId, isActive: true, meetingSchedule: { day: 'friday', time: '6:00 PM', frequency: 'weekly', location: 'Host home — Surulere', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: distBethel, name: 'Bethel', type: 'district', branch: branchId, districtPastor: idPastorAyo, isActive: true, meetingSchedule: { day: 'friday', time: '6:30 PM', frequency: 'weekly', location: 'Host home — Anthony', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: distZion, name: 'Zion', type: 'district', branch: branchId, isActive: true, meetingSchedule: { day: 'friday', time: '6:00 PM', frequency: 'weekly', location: 'Host home — Gbagada', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: distGoshen, name: 'Goshen', type: 'district', branch: branchId, isActive: true, meetingSchedule: { day: 'saturday', time: '4:00 PM', frequency: 'weekly', location: 'Host home — Ikeja', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: distSmoove, name: 'SMOOVE Army', type: 'district', branch: branchId, isActive: true, meetingSchedule: { day: 'friday', time: '7:00 PM', frequency: 'weekly', location: 'Online + Yaba hub', isVirtual: true, virtualLink: 'https://zoom.us/j/example' }, createdAt: new Date(), updatedAt: new Date() },
    // Ministry groups (directorates)
    { _id: ministryDiscipleship, name: 'Discipleship', type: 'ministry', branch: branchId, isActive: true, description: 'Oversees GIA & HOBz — the first-timer-to-worker pipeline', vision: 'Every member growing into a worker', createdAt: new Date(), updatedAt: new Date() },
    { _id: ministryWorship, name: 'Worship', type: 'ministry', branch: branchId, isActive: true, description: 'Oversees The Beckoners — ushering, protocol, worship experience', vision: 'Creating an atmosphere of worship', createdAt: new Date(), updatedAt: new Date() },
    { _id: ministryMissions, name: 'Missions', type: 'ministry', branch: branchId, isActive: true, description: 'Oversees LDI — outreach, church planting, missions', vision: 'Reaching the unreached in every nation', createdAt: new Date(), updatedAt: new Date() },
    // Units
    { _id: unitGIA, name: 'GIA', type: 'unit', branch: branchId, unitHead: idComfort, parentGroup: ministryDiscipleship, isActive: true, description: 'Guest Integration & Assimilation — first-timer follow-up and onboarding', meetingSchedule: { day: 'wednesday', time: '6:00 PM', frequency: 'weekly', location: 'Anthony Campus — Room A', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: unitHOBz, name: 'HOBz', type: 'unit', branch: branchId, unitHead: idAfolake, parentGroup: ministryDiscipleship, isActive: true, description: 'House of Builders — cohort training and member development', meetingSchedule: { day: 'wednesday', time: '6:00 PM', frequency: 'weekly', location: 'Anthony Campus — Room B', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: unitBeckoners, name: 'The Beckoners', type: 'unit', branch: branchId, parentGroup: ministryWorship, isActive: true, description: 'Ushering, protocol & worship experience team', meetingSchedule: { day: 'saturday', time: '10:00 AM', frequency: 'biweekly', location: 'Anthony Campus — Auditorium', isVirtual: false }, createdAt: new Date(), updatedAt: new Date() },
    { _id: unitLDI, name: 'LDI', type: 'unit', branch: branchId, unitHead: idThankGod, parentGroup: ministryMissions, isActive: true, description: 'Leadership Development Initiative — missions, outreach & church planting', meetingSchedule: { day: 'thursday', time: '7:00 PM', frequency: 'weekly', location: 'Online', isVirtual: true, virtualLink: 'https://zoom.us/j/ldi' }, createdAt: new Date(), updatedAt: new Date() },
  ];
  await db.collection('groups').insertMany(groups);
  console.log(`   ${groups.length} groups (5 districts + 3 ministries + 4 units)`);

  // Helper: set ministry directors + linkedUnits on ministry groups (updated after members created)
  const ministryDirectorMap = {
    [ministryDiscipleship.toString()]: { dir: idJola, units: [unitGIA, unitHOBz] },
    [ministryWorship.toString()]: { dir: null, units: [unitBeckoners] },
    [ministryMissions.toString()]: { dir: idBlessing, units: [unitLDI] },
  };

  // ── 5. Create 7 tester members (no dummy data) ──
  console.log('5. Creating 7 tester members...');
  const hashedPw = await bcrypt.hash(PASSWORD, 10);
  const now = new Date();

  const spiritualFull = {
    foundationClass: { completed: true, completionDate: ago(180) },
    baptismClass: { completed: true, completionDate: ago(150) },
    membershipClass: { completed: true, completionDate: ago(120) },
    leadershipClass: { completed: true, completionDate: ago(90) },
  };

  const engHigh = { lastAttendance: ago(3), attendanceCount: 40, engagementScore: 90 };

  // The 7 testers
  const testers = [
    { _id: idThankGod, firstName: 'ThankGod', lastName: 'George', email: 'gis.superadmin@test.local', phone: '08030000001', role: roleSuperAdmin, membershipStatus: 'LXL', district: distEden, unit: unitLDI, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idComfort, firstName: 'Comfort', lastName: 'Igunbor', email: 'gis.gia-lead@test.local', phone: '08030000002', role: roleGIALead, membershipStatus: 'LXL', district: distEden, unit: unitGIA, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idAfolake, firstName: 'Afolake', lastName: 'Afolabi', email: 'gis.hobz-lead@test.local', phone: '08030000003', role: roleHOBzLead, membershipStatus: 'LXL', district: distBethel, unit: unitHOBz, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idEmmanuella, firstName: 'Emmanuella', lastName: 'Anyabuike', email: 'gis.admin@test.local', phone: '08030000004', role: roleAdmin, membershipStatus: 'LXL', district: distBethel, unit: unitBeckoners, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idJola, firstName: 'Jola', lastName: 'Atoki', email: 'gis.dir-discipleship@test.local', phone: '08030000005', role: roleMinistryDirector, membershipStatus: 'DIRECTOR', district: distBethel, unit: null, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idBlessing, firstName: 'Blessing', lastName: 'Ogunleye', email: 'gis.dir-missions@test.local', phone: '08030000006', role: roleMinistryDirector, membershipStatus: 'DIRECTOR', district: distZion, unit: null, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
    { _id: idPastorAyo, firstName: 'Ayo', lastName: 'Arowele', email: 'gis.district-pastor@test.local', phone: '08030000007', role: roleDistrictPastor, membershipStatus: 'PASTOR', district: distBethel, unit: null, branch: branchId, spiritualJourney: spiritualFull, engagement: engHigh },
  ];

  const members = [];

  for (const t of testers) {
    members.push({
      _id: t._id,
      firstName: t.firstName, lastName: t.lastName,
      email: t.email, phone: t.phone,
      password: hashedPw,
      role: t.role,
      membershipStatus: t.membershipStatus,
      systemRoles: ['member'],
      // Only these two show in member lists and can be given first-timers to follow up;
      // the other testers are sign-in accounts only.
      accountType: ['gis.superadmin@test.local', 'gis.gia-lead@test.local'].includes(t.email) ? 'member' : 'operational',
      district: t.district,
      unit: t.unit,
      branch: t.branch,
      isActive: true,
      gender: 'male',
      dateJoined: ago(365),
      spiritualJourney: t.spiritualJourney,
      engagement: t.engagement,
      createdAt: ago(365), updatedAt: now,
    });
  }

  // Fix gender for female testers
  members.find(m => m.email === 'gis.gia-lead@test.local').gender = 'female';
  members.find(m => m.email === 'gis.hobz-lead@test.local').gender = 'female';
  members.find(m => m.email === 'gis.admin@test.local').gender = 'female';
  members.find(m => m.email === 'gis.dir-discipleship@test.local').gender = 'female';
  members.find(m => m.email === 'gis.dir-missions@test.local').gender = 'female';

  await db.collection('members').deleteMany({});
  await db.collection('members').insertMany(members);
  console.log(`   ${members.length} tester members created`);

  // ── 5b. Populate members arrays on groups + set ministry directors + linked units ──
  console.log('5b. Populating group members arrays...');

  const districtMembersMap = {};
  const unitMembersMap = {};
  for (const m of members) {
    if (m.district) {
      const dk = m.district.toString();
      (districtMembersMap[dk] = districtMembersMap[dk] || []).push(m._id);
    }
    if (m.unit) {
      const uk = m.unit.toString();
      (unitMembersMap[uk] = unitMembersMap[uk] || []).push(m._id);
    }
  }

  for (const [gid, memberIds] of Object.entries(districtMembersMap)) {
    await db.collection('groups').updateOne(
      { _id: new ObjectId(gid) },
      { $set: { members: memberIds, currentMemberCount: memberIds.length } }
    );
    const g = groups.find(g => g._id.toString() === gid);
    console.log(`   District "${g?.name}": ${memberIds.length} members`);
  }

  for (const [gid, memberIds] of Object.entries(unitMembersMap)) {
    await db.collection('groups').updateOne(
      { _id: new ObjectId(gid) },
      { $set: { members: memberIds, currentMemberCount: memberIds.length } }
    );
    const g = groups.find(g => g._id.toString() === gid);
    console.log(`   Unit "${g?.name}": ${memberIds.length} members`);
  }

  for (const [mid, cfg] of Object.entries(ministryDirectorMap)) {
    const update = { linkedUnits: cfg.units };
    if (cfg.dir) update.ministryDirector = cfg.dir;
    const ministryMembers = [];
    for (const uid of cfg.units) {
      const unitMembers = unitMembersMap[uid.toString()] || [];
      ministryMembers.push(...unitMembers);
    }
    update.members = [...new Set(ministryMembers.map(m => m.toString()))].map(id => new ObjectId(id));
    update.currentMemberCount = update.members.length;
    await db.collection('groups').updateOne({ _id: new ObjectId(mid) }, { $set: update });
    const g = groups.find(g => g._id.toString() === mid);
    console.log(`   Ministry "${g?.name}": director=${cfg.dir ? 'set' : 'none'}, ${update.members.length} members, ${cfg.units.length} linked units`);
  }

  // ── 6. Create invitations ──
  console.log('6. Creating invitations...');
  await db.collection('userinvitations').deleteMany({});
  const invitations = members.map(m => ({
    member: m._id, role: m.role, branch: branchId,
    temporaryPassword: PASSWORD, status: 'accepted',
    invitedBy: idThankGod, expiresAt: future(365),
    emailSent: true, emailSentAt: now, acceptedAt: ago(30),
    resendCount: 0, createdAt: ago(30), updatedAt: now,
  }));
  await db.collection('userinvitations').insertMany(invitations);
  console.log(`   ${invitations.length} invitations created`);

  // ── 7. Create attendance records (testers only, 3 Sundays) ──
  console.log('7. Creating attendance records...');
  await db.collection('serviceattendances').deleteMany({});
  const attendances = [];

  const mostRecentSunday = getMostRecentSunday();
  const sundays = [
    mostRecentSunday,
    new Date(mostRecentSunday.getTime() - days(7)),
    new Date(mostRecentSunday.getTime() - days(14)),
  ];

  for (const sunday of sundays) {
    for (const m of members) {
      if (Math.random() < 0.9) {
        attendances.push({
          _id: oid(), member: m._id, branch: branchId,
          serviceDate: sunday, serviceType: 'sunday_first_service',
          status: Math.random() < 0.85 ? 'present' : 'late',
          checkInMethod: 'manual',
          createdAt: sunday, updatedAt: sunday,
        });
      }
    }

    const midweek = new Date(sunday.getTime() - days(4));
    for (const m of members) {
      if (Math.random() < 0.6) {
        attendances.push({
          _id: oid(), member: m._id, branch: branchId,
          serviceDate: midweek, serviceType: 'midweek_service',
          status: 'present', checkInMethod: 'manual',
          createdAt: midweek, updatedAt: midweek,
        });
      }
    }
  }

  if (attendances.length) {
    await db.collection('serviceattendances').insertMany(attendances);
  }
  console.log(`   ${attendances.length} attendance records (3 Sundays + midweek)`);

  // ── 8. Create service reports (3 Sundays) ──
  console.log('8. Creating service reports...');
  await db.collection('servicereports').deleteMany({});
  const serviceReports = [];
  for (const sunday of sundays) {
    const sundayAttendees = attendances.filter(a =>
      a.serviceType === 'sunday_first_service' &&
      Math.abs(a.serviceDate.getTime() - sunday.getTime()) < days(1)
    ).length;

    serviceReports.push({
      _id: oid(), branch: branchId,
      date: sunday, serviceTitle: 'Sunday First Service',
      totalAttendance: sundayAttendees,
      maleAttendance: Math.round(sundayAttendees * 0.45),
      femaleAttendance: Math.round(sundayAttendees * 0.55),
      newVisitors: Math.floor(Math.random() * 5) + 3,
      salvations: Math.floor(Math.random() * 2),
      status: 'approved',
      submittedBy: idThankGod,
      createdAt: sunday, updatedAt: sunday,
    });
  }
  await db.collection('servicereports').insertMany(serviceReports);
  console.log(`   ${serviceReports.length} service reports`);

  // ── 9. Create 50 first-timers across the past 3 Sundays ──
  console.log('9. Creating 50 first-timers...');
  await db.collection('firsttimers').deleteMany({});

  const firstNames = [
    'Adaeze', 'Tunde', 'Kemi', 'Chinedu', 'Funmilayo', 'Gbenga', 'Halima',
    'Ifeanyi', 'Joy', 'Kunle', 'Laide', 'Musa', 'Nneka', 'Obinna', 'Peace',
    'Rotimi', 'Sade', 'Tobi', 'Uche', 'Victoria', 'Wale', 'Yetunde', 'Zainab',
    'Bolu', 'Chiamaka', 'Damilola', 'Emmanuel', 'Folake', 'Gift', 'Henry',
    'Ifeoma', 'Joshua', 'Kehinde', 'Lilian', 'Michael', 'Ngozi', 'Olumide',
    'Priscilla', 'Raymond', 'Stella', 'Taiwo', 'Uzoma', 'Vivian', 'Wisdom',
    'Yemi', 'Amina', 'Biodun', 'Chidinma', 'Daniel', 'Esther',
  ];

  const lastNames = [
    'Adeyemi', 'Nwosu', 'Okeke', 'Bakare', 'Ogunbiyi', 'Taiwo', 'Ibrahim',
    'Eze', 'Okonkwo', 'Fashola', 'Johnson', 'Akinola', 'Chukwu', 'Oladipo',
    'Adewale', 'Ogundimu', 'Akindele', 'Martins', 'Onwuka', 'Bassey',
    'Yusuf', 'Akpan', 'Adekunle', 'Ojo', 'Nnamdi', 'Obi', 'Balogun',
    'Lawal', 'Olawale', 'Adebayo', 'Afolabi', 'Danjuma', 'Musa', 'Aliyu',
    'Ogundare', 'Nwachukwu', 'Ekwueme', 'Abubakar', 'Okafor', 'Emeka',
    'Adeleke', 'Babatunde', 'Chibuzo', 'Daramola', 'Effiong', 'Fatima',
    'Garba', 'Hassan', 'Idowu', 'Jegede',
  ];

  const sources = ['Social media', 'Walk-in', 'Invited by friend', 'Outreach', 'Online', 'Flyer/Banner'];

  const femaleFirstNames = new Set([
    'Adaeze', 'Kemi', 'Funmilayo', 'Halima', 'Joy', 'Laide', 'Nneka', 'Peace',
    'Sade', 'Victoria', 'Yetunde', 'Zainab', 'Chiamaka', 'Folake', 'Gift',
    'Ifeoma', 'Lilian', 'Ngozi', 'Priscilla', 'Stella', 'Vivian', 'Amina',
    'Chidinma', 'Esther', 'Kehinde',
  ]);

  // Distribute: 18 on Sunday 1 (most recent), 17 on Sunday 2, 15 on Sunday 3 (oldest)
  const distribution = [18, 17, 15];
  const firstTimers = [];
  let ftIndex = 0;

  for (let s = 0; s < 3; s++) {
    const visitDate = sundays[s];
    const count = distribution[s];

    for (let i = 0; i < count; i++) {
      const fn = firstNames[ftIndex];
      const ln = lastNames[ftIndex];
      const isFemale = femaleFirstNames.has(fn);

      firstTimers.push({
        _id: oid(),
        firstName: fn,
        lastName: ln,
        email: `${fn.toLowerCase()}.${ln.toLowerCase().charAt(0)}${ftIndex + 1}@test.local`,
        phone: `0809900${String(ftIndex + 1).padStart(4, '0')}`,
        gender: isFemale ? 'female' : 'male',
        branch: branchId,
        dateOfVisit: visitDate,
        source: sources[ftIndex % sources.length],
        followUpCount: 0,
        converted: false,
        assignedTo: null,
        status: 'new',
        notes: '',
        createdAt: visitDate,
        updatedAt: visitDate,
      });

      ftIndex++;
    }
  }

  await db.collection('firsttimers').insertMany(firstTimers);
  console.log(`   ${firstTimers.length} first-timers created`);
  console.log(`     Sunday ${sundays[0].toISOString().slice(0, 10)}: ${distribution[0]} visitors`);
  console.log(`     Sunday ${sundays[1].toISOString().slice(0, 10)}: ${distribution[1]} visitors`);
  console.log(`     Sunday ${sundays[2].toISOString().slice(0, 10)}: ${distribution[2]} visitors`);

  // ── 10. Clear cohorts and trainees (clean slate for testing) ──
  console.log('10. Clearing cohorts and trainees (clean slate)...');
  await db.collection('cohorts').deleteMany({});
  await db.collection('worker_trainees').deleteMany({});
  console.log('   Cleared (testers will create cohorts through the platform)');

  // ── 11. Clear workforce ratings (clean slate) ──
  console.log('11. Clearing workforce ratings...');
  await db.collection('workforceratings').deleteMany({});
  console.log('   Cleared');

  // ── Summary ──
  console.log('\n════════════════════════════════════════════');
  console.log('  GIS TEST DATABASE READY');
  console.log('════════════════════════════════════════════');
  console.log(`  Database: ${TGT_DB}`);
  console.log(`  Members: ${members.length} (testers only)`);
  console.log(`  Attendance records: ${attendances.length}`);
  console.log(`  First-timers: ${firstTimers.length} (across 3 Sundays)`);
  console.log(`  Cohorts: 0 (clean slate)`);
  console.log('  Password sign-in: off (testers open the preview from the live CRM dashboard)');
  console.log('');
  console.log('  TESTER LOGINS:');
  console.log('  ┌──────────────────────────────┬──────────────────────────────────────┬────────────────────┐');
  console.log('  │ Role                         │ Email                                │ Perms              │');
  console.log('  ├──────────────────────────────┼──────────────────────────────────────┼────────────────────┤');

  const testerInfo = [
    ['Super Admin (LDI Lead)', 'gis.superadmin@test.local', allPermIds.length],
    ['GIA Lead (Unit Leader)', 'gis.gia-lead@test.local', giaPerms.length],
    ['HOBz Lead (Unit Leader)', 'gis.hobz-lead@test.local', hobzPerms.length],
    ['Admin', 'gis.admin@test.local', allPermIds.length],
    ['Ministry Dir — Discipleship', 'gis.dir-discipleship@test.local', directorPerms.length],
    ['Ministry Dir — Missions', 'gis.dir-missions@test.local', directorPerms.length],
    ['District Pastor (Bethel)', 'gis.district-pastor@test.local', pastorPerms.length],
  ];
  for (const [role, email, permCount] of testerInfo) {
    console.log(`  │ ${role.padEnd(28)} │ ${email.padEnd(36)} │ ${String(permCount).padStart(4)} permissions │`);
  }
  console.log('  └──────────────────────────────┴──────────────────────────────────────┴────────────────────┘');
  console.log('');
  console.log('  FIRST-TIMERS:');
  console.log(`    ${distribution[0]} on ${sundays[0].toISOString().slice(0, 10)} (most recent Sunday)`);
  console.log(`    ${distribution[1]} on ${sundays[1].toISOString().slice(0, 10)}`);
  console.log(`    ${distribution[2]} on ${sundays[2].toISOString().slice(0, 10)} (oldest)`);
  console.log('    All unassigned, 0 follow-ups — ready for GIA Lead to manage');
  console.log('');
  console.log('  To cleanup: node seed-gis-full.js --drop');
  console.log('════════════════════════════════════════════\n');

  await client.close();
}

main().catch(err => { console.error('FATAL:', err); process.exit(1); });
