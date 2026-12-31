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
 * Every compiled schema under dist/ is covered: nothing is listed by hand, so
 * a schema added later is picked up on the next run.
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

// A schema export is "<Model>Schema"; the model (and so the collection) takes
// the class name. Add an entry here only if a model is registered under a
// different name. Schemas that are only embedded in others have no collection
// and are listed as such in the output.
const MODEL_NAME_OVERRIDES = {};

function discoverSchemas() {
  const fs = require('fs');
  const found = [];
  (function walk(dir) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (/schemas?\.js$/.test(f)) {
        const mod = require(full);
        for (const [key, value] of Object.entries(mod)) {
          if (value instanceof mongoose.Schema && /Schema$/.test(key)) {
            found.push([MODEL_NAME_OVERRIDES[key] || key.replace(/Schema$/, ''), value]);
          }
        }
      }
    }
  })(path.join(__dirname, '..', 'dist'));
  return found.sort((a, b) => a[0].localeCompare(b[0]));
}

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

/**
 * Unique indexes that include an id field: records that differ only in the
 * form of that id would collide once converted. Returns the clashing groups.
 */
async function uniqueConflicts(coll, dotted) {
  const clashes = [];
  for (const ix of await coll.indexes()) {
    if (!ix.unique) continue;
    const keys = Object.keys(ix.key);
    if (!keys.some((k) => dotted.includes(k))) continue;
    const id = {};
    keys.forEach((k, i) => {
      id['k' + i] = dotted.includes(k)
        ? { $convert: { input: '$' + k, to: 'string', onError: '$' + k, onNull: null } }
        : '$' + k;
    });
    // A partial index that only covers records whose id is already an ObjectId
    // has been ignoring text-id records; after conversion they join it. So a
    // filter that mentions an id field is not applied when looking for clashes.
    const pfe = ix.partialFilterExpression;
    const partial = pfe && !Object.keys(pfe).some((k) => dotted.includes(k)) ? pfe : null;
    const pipeline = [];
    if (partial) pipeline.push({ $match: partial });
    pipeline.push(
      { $match: { $or: keys.filter((k) => dotted.includes(k)).map((k) => ({ [k]: { $type: 'string' } })) } },
    );
    // Only groups containing a text id can newly collide; find their partners.
    const withText = await coll.aggregate([...pipeline, { $group: { _id: id } }]).toArray();
    if (!withText.length) continue;
    const all = await coll
      .aggregate(
        [
          ...(partial ? [{ $match: partial }] : []),
          { $group: { _id: id, n: { $sum: 1 }, ids: { $push: '$_id' } } },
          { $match: { n: { $gt: 1 } } },
        ],
        ix.collation ? { collation: ix.collation } : {},
      )
      .toArray();
    all.forEach((g) => clashes.push({ index: ix.name, key: g._id, ids: g.ids }));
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
  const existing = new Set((await mongoose.connection.db.listCollections().toArray()).map((c) => c.name));
  const skipped = [];
  const clean = [];

  for (const [name, schema] of discoverSchemas()) {
    const model = mongoose.model(name, schema);
    const paths = idPaths(schema);
    if (!paths.length) continue;
    if (!existing.has(model.collection.name)) {
      skipped.push(`${name} (${model.collection.name})`);
      continue;
    }
    const coll = mongoose.connection.db.collection(model.collection.name);
    const dotted = paths.map((p) => p.filter((s) => s !== '[]').join('.'));
    const filter = { $or: [...new Set(dotted)].map((p) => ({ [p]: { $type: 'string' } })) };

    const stats = { converted: 0, removed: 0, deduped: 0, invalid: [] };
    const perPath = {};
    const ops = [];
    let docs = 0;

    const clashes = await uniqueConflicts(coll, dotted);
    if (clashes.length) {
      blocked = true;
      console.log(`\n${name} (${coll.collectionName}): BLOCKED, ${clashes.length} group(s) of records would collide on a unique index:`);
      clashes.slice(0, 10).forEach((c) => console.log(`  ${c.index}: ${JSON.stringify(c.key)} -> ${c.ids.join(', ')}`));
      console.log('  Resolve these first; nothing was changed in this collection.');
      continue;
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

    if (!docs) {
      clean.push(name);
      continue;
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

  console.log(`\nAlready clean (${clean.length}): ${clean.join(', ')}`);
  console.log(`No collection in this database (${skipped.length}): ${skipped.join(', ')}`);
  console.log(`\nTotal values ${APPLY ? 'converted' : 'to convert'}: ${totalConverted}`);
  await mongoose.disconnect();
  if (blocked) process.exitCode = 2;
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
