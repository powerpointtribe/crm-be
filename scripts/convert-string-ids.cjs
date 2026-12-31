/* eslint-disable no-console */
/**
 * Convert id fields that were saved as text into real ObjectIds.
 *
 * Background: id fields declared with `type: Types.ObjectId` were not cast by
 * @nestjs/mongoose, so ids arriving from requests were saved as strings while
 * seeded/imported records held ObjectIds. The schemas listed below now declare
 * those fields with `MongooseSchema.Types.ObjectId`. This script brings the
 * stored data in line. It must run together with the deploy of that change.
 *
 * The id paths are read from the compiled schemas, so the script and the app
 * cannot disagree about which fields are ids.
 *
 * Usage (build first: npm run build):
 *   MONGODB_URI=... DATABASE_NAME=... node scripts/convert-string-ids.cjs            # report only
 *   MONGODB_URI=... DATABASE_NAME=... node scripts/convert-string-ids.cjs --apply    # write
 *   ... --apply --unset-invalid   # also remove values that are not ids at all
 *   ... --apply --backup <file>   # first save the original values of every record it changes
 *
 * Safe to re-run: a second run finds nothing left to convert.
 */
const path = require('path');
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const UNSET_INVALID = process.argv.includes('--unset-invalid');
const BACKUP = process.argv.includes('--backup') ? process.argv[process.argv.indexOf('--backup') + 1] : null;
const backup = [];
const dist = (p) => path.join(__dirname, '..', 'dist', p);

// [model name, compiled schema file, exported schema]
const MODELS = [
  ['Member', 'members/schemas/member.schema.js', 'MemberSchema'],
  ['FirstTimer', 'first-timers/schemas/first-timer.schema.js', 'FirstTimerSchema'],
  ['Group', 'groups/schemas/group.schema.js', 'GroupSchema'],
  ['ServiceAttendance', 'service-attendance/schemas/service-attendance.schema.js', 'ServiceAttendanceSchema'],
  ['ServiceSchedule', 'service-attendance/schemas/service-schedule.schema.js', 'ServiceScheduleSchema'],
  ['WorkforceRating', 'workforce-rating/schemas/workforce-rating.schema.js', 'WorkforceRatingSchema'],
];

const HEX = /^[0-9a-fA-F]{24}$/;
const { ObjectId } = mongoose.Types;

/** Every id path in a schema, as an array of segments; '[]' marks an array level. */
function idPaths(schema, prefix = []) {
  const out = [];
  schema.eachPath((name, type) => {
    if (name === '_id' && prefix.length === 0) return;
    const segs = [...prefix, ...name.split('.')];
    if (type.instance === 'ObjectId' || type.instance === 'ObjectID') {
      if (name !== '_id') out.push(segs);
    } else if (type.instance === 'Array') {
      const inner = type.$embeddedSchemaType || type.embeddedSchemaType || type.caster;
      if (type.schema) out.push(...idPaths(type.schema, [...segs, '[]']));
      else if (inner && (inner.instance === 'ObjectId' || inner.instance === 'ObjectID')) {
        out.push([...segs, '[]']);
      }
    } else if (type.schema) {
      out.push(...idPaths(type.schema, segs));
    }
  });
  return out;
}

/**
 * Walk one id path through a value. Returns the converted value; `stats`
 * collects what happened. REMOVE marks a value to be dropped.
 */
const REMOVE = Symbol('remove');
function convert(value, segs, stats, label) {
  if (segs.length === 0) {
    if (typeof value !== 'string') return value;
    const v = value.trim();
    if (HEX.test(v)) {
      stats.converted++;
      return new ObjectId(v);
    }
    stats.invalid.push({ path: label, value });
    if (v === '' || UNSET_INVALID) {
      stats.removed++;
      return REMOVE;
    }
    return value;
  }
  const [head, ...rest] = segs;
  if (head === '[]') {
    if (!Array.isArray(value)) return value;
    const next = [];
    for (const item of value) {
      const c = convert(item, rest, stats, label);
      if (c !== REMOVE) next.push(c);
    }
    if (rest.length === 0) {
      // An id held in both forms would now appear twice.
      const seen = new Set();
      const unique = next.filter((x) => {
        const k = String(x);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      stats.deduped += next.length - unique.length;
      return unique;
    }
    return next;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  if (!(head in value)) return value;
  const c = convert(value[head], rest, stats, label);
  if (c === REMOVE) {
    const copy = { ...value };
    delete copy[head];
    return copy;
  }
  if (c === value[head]) return value;
  return { ...value, [head]: c };
}

async function groupConflicts(coll) {
  // Unique index {name, branch, isActive} on active groups: two same-named
  // groups whose campus differs only in form would collide after conversion.
  const groups = await coll.find({ isActive: true }, { projection: { name: 1, branch: 1 } }).toArray();
  const seen = new Map();
  const clashes = [];
  for (const g of groups) {
    const key = `${String(g.name).toLowerCase()}|${String(g.branch)}`;
    if (seen.has(key)) clashes.push([seen.get(key), g._id, g.name]);
    else seen.set(key, g._id);
  }
  return clashes;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.DATABASE_NAME;
  if (!uri || !dbName) throw new Error('Set MONGODB_URI and DATABASE_NAME');

  await mongoose.connect(uri, { dbName });
  const host = mongoose.connection.host;
  console.log(`Database: ${dbName} on ${host}`);
  console.log(APPLY ? 'Mode: APPLY (writing changes)' : 'Mode: report only (no changes)');

  let totalConverted = 0;
  let blocked = false;

  for (const [name, file, exportName] of MODELS) {
    const schema = require(dist(file))[exportName];
    const model = mongoose.model(name, schema);
    const coll = mongoose.connection.db.collection(model.collection.name);
    const paths = idPaths(schema);
    const dotted = paths.map((p) => p.filter((s) => s !== '[]').join('.'));
    const filter = { $or: [...new Set(dotted)].map((p) => ({ [p]: { $type: 'string' } })) };

    const stats = { converted: 0, removed: 0, deduped: 0, invalid: [] };
    const perPath = {};
    const ops = [];
    let docs = 0;

    if (name === 'Group') {
      const clashes = await groupConflicts(coll);
      if (clashes.length) {
        blocked = true;
        console.log(`\n${name} (${coll.collectionName}): BLOCKED, ${clashes.length} duplicate active group name(s) in one campus:`);
        clashes.forEach(([a, b, n]) => console.log(`  "${n}": ${a} and ${b}`));
        console.log('  Resolve these first; nothing was changed in this collection.');
        continue;
      }
    }

    for await (const doc of coll.find(filter)) {
      docs++;
      const set = {};
      const unset = {};
      let working = doc;
      paths.forEach((segs, i) => {
        const before = stats.converted;
        working = convert(working, segs, stats, dotted[i]);
        const n = stats.converted - before;
        if (n) perPath[dotted[i]] = (perPath[dotted[i]] || 0) + n;
      });
      for (const key of new Set(paths.map((p) => p[0]))) {
        if (working[key] === doc[key]) continue;
        if (key in working) set[key] = working[key];
        else unset[key] = '';
      }
      if (
        name === 'Group' &&
        Array.isArray(set.members) &&
        Array.isArray(doc.members) &&
        doc.currentMemberCount === doc.members.length &&
        set.members.length !== doc.members.length
      ) {
        set.currentMemberCount = set.members.length;
      }
      const update = {};
      if (Object.keys(set).length) update.$set = set;
      if (Object.keys(unset).length) update.$unset = unset;
      if (Object.keys(update).length) {
        ops.push({ updateOne: { filter: { _id: doc._id }, update } });
        const before = {};
        [...Object.keys(set), ...Object.keys(unset)].forEach((k) => (before[k] = doc[k]));
        backup.push({ collection: coll.collectionName, _id: doc._id, before });
      }
    }

    console.log(`\n${name} (${coll.collectionName}): ${docs} record(s) with text ids, ${stats.converted} value(s) to convert`);
    Object.entries(perPath).forEach(([p, n]) => console.log(`  ${p}: ${n}`));
    if (stats.deduped) console.log(`  duplicate array entries merged: ${stats.deduped}`);
    if (stats.invalid.length) {
      console.log(`  not valid ids: ${stats.invalid.length} (${stats.removed} ${APPLY ? 'removed' : 'would be removed'})`);
      stats.invalid.slice(0, 10).forEach((x) => console.log(`    ${x.path} = ${JSON.stringify(x.value)}`));
    }
    totalConverted += stats.converted;

    if (APPLY && BACKUP && ops.length) {
      // Written before the changes, so the originals exist even if a write fails.
      require('fs').writeFileSync(BACKUP, mongoose.mongo.BSON.EJSON.stringify(backup, null, 1));
    }
    if (APPLY && ops.length) {
      for (let i = 0; i < ops.length; i += 500) {
        await coll.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      }
      console.log(`  written: ${ops.length} record(s)`);
    }
  }

  console.log(`\nTotal values ${APPLY ? 'converted' : 'to convert'}: ${totalConverted}`);
  await mongoose.disconnect();
  if (blocked) process.exitCode = 2;
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
