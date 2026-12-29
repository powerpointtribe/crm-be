/**
 * Seed sermons from YouTube data (ppt_sermons_structured.json).
 *
 *   MONGODB_URI='<your-connection-string>' \
 *   DATABASE_NAME=church_management_system \
 *   npm run seed:sermons-yt
 *
 * - Upserts series by slug (safe to re-run).
 * - Upserts sermons by youtubeId (safe to re-run).
 * - Publishes everything.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { connect, disconnect, model, Types } from 'mongoose';
import {
  WebSeries,
  WebSeriesSchema,
} from '../website/schemas/web-series.schema';
import {
  WebSermon,
  WebSermonSchema,
  SermonService,
} from '../website/schemas/web-sermon.schema';
import {
  WebPastor,
  WebPastorSchema,
} from '../website/schemas/web-content.schema';
import { PublishStatus } from '../website/schemas/publishing';
import { slugify } from '../website/utils/text.util';

interface VideoEntry {
  id: string;
  title: string;
  duration: string;
  url: string;
}

interface SermonData {
  series: Record<string, VideoEntry[]>;
  standalone: VideoEntry[];
  total: number;
}

function parseDuration(dur: string): number | undefined {
  if (!dur) return undefined;
  const parts = dur.split(':').map(Number);
  if (parts.some(isNaN)) return undefined;
  if (parts.length === 3)
    return parts[0] * 60 + parts[1] + (parts[2] > 30 ? 1 : 0);
  if (parts.length === 2) return parts[0] + (parts[1] > 30 ? 1 : 0);
  return parts[0] || undefined;
}

function extractSpeaker(title: string): string {
  const patterns = [
    /(?:Pastor|Apostle|Minister|Min\.|Dr\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/i,
    /Mr\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/i,
  ];
  for (const p of patterns) {
    const m = title.match(p);
    if (m) return m[0].replace(/\s*\(.*$/, '').trim();
  }
  return 'Pastor Dami Oguntunde';
}

function extractPartNumber(title: string): number | undefined {
  const m = title.match(/(\d+)\.0\b/);
  if (m) return parseInt(m[1], 10);
  const m2 = title.match(/(?:part|prt|session)\s*(\d+)/i);
  if (m2) return parseInt(m2[1], 10);
  return undefined;
}

function classifyService(title: string): SermonService {
  const t = title.toLowerCase();
  if (
    t.includes('bible study') ||
    t.includes('wow') ||
    t.includes('web of wisdom')
  )
    return SermonService.BIBLE_STUDY;
  if (
    t.includes('sozo') ||
    t.includes('juba') ||
    t.includes('júbà') ||
    t.includes('lbs') ||
    t.includes('summit') ||
    t.includes('special') ||
    t.includes('travail') ||
    t.includes('friendship') ||
    t.includes('worship')
  )
    return SermonService.SPECIAL;
  return SermonService.SUNDAY;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.DATABASE_NAME;
  if (!uri || !dbName) throw new Error('Set MONGODB_URI and DATABASE_NAME.');

  const dataPath = join(__dirname, '../../ppt_sermons_structured.json');
  let data: SermonData;
  try {
    data = JSON.parse(readFileSync(dataPath, 'utf-8'));
  } catch {
    throw new Error(
      `Cannot read ${dataPath}. Copy ppt_sermons_structured.json to the project root.`,
    );
  }

  await connect(uri, { dbName });
  console.log(`Connected to ${dbName}`);

  const Series = model(WebSeries.name, WebSeriesSchema);
  const Sermon = model(WebSermon.name, WebSermonSchema);
  const Pastor = model(WebPastor.name, WebPastorSchema);

  // Build pastor lookup
  const pastorDocs = await Pastor.find({}).lean();
  const pastorMap = new Map<string, Types.ObjectId>();
  for (const p of pastorDocs) {
    const key = p.name.toLowerCase().replace(/\s+/g, ' ').trim();
    pastorMap.set(key, p._id);
  }
  console.log(`Found ${pastorMap.size} pastors for speaker linking`);

  function findPastor(speaker: string): Types.ObjectId | null {
    const key = speaker.toLowerCase().replace(/\s+/g, ' ').trim();
    if (pastorMap.has(key)) return pastorMap.get(key)!;
    for (const [k, v] of pastorMap) {
      if (key.includes(k) || k.includes(key)) return v;
      const lastName = k.split(' ').pop()!;
      if (key.includes(lastName) && key.includes('pastor')) return v;
    }
    return null;
  }

  let seriesUpserted = 0;
  let sermonsUpserted = 0;

  // ── Series ──
  const seriesMap = new Map<string, Types.ObjectId>();
  for (const [seriesName, episodes] of Object.entries(data.series)) {
    const slug = slugify(seriesName);
    const speaker = extractSpeaker(episodes[0]?.title || '');
    const service = classifyService(seriesName);
    const serviceLabel =
      service === SermonService.BIBLE_STUDY
        ? 'Bible Study'
        : service === SermonService.SPECIAL
          ? 'Special'
          : 'Sunday Service';

    const doc = await Series.findOneAndUpdate(
      { slug },
      {
        $set: {
          title: seriesName,
          speaker,
          serviceLabel,
          status: PublishStatus.PUBLISHED,
        },
        $setOnInsert: {
          slug,
          startDate: new Date(),
          description: `${episodes.length} messages in this series.`,
        },
      },
      { upsert: true, new: true },
    );
    seriesMap.set(seriesName, doc._id);
    seriesUpserted++;
  }
  console.log(`Upserted ${seriesUpserted} series`);

  // ── Sermons from series ──
  for (const [seriesName, episodes] of Object.entries(data.series)) {
    const seriesId = seriesMap.get(seriesName)!;
    for (let i = 0; i < episodes.length; i++) {
      const ep = episodes[i];
      const speaker = extractSpeaker(ep.title);
      const partNumber = extractPartNumber(ep.title) ?? episodes.length - i;
      const dur = parseDuration(ep.duration);
      const service = classifyService(ep.title) || classifyService(seriesName);
      const speakerPastor = findPastor(speaker);

      await Sermon.findOneAndUpdate(
        { youtubeId: ep.id },
        {
          $set: {
            title: ep.title,
            speaker,
            service,
            durationMin: dur,
            partNumber,
            series: seriesId,
            speakerPastor,
            status: PublishStatus.PUBLISHED,
          },
          $setOnInsert: {
            youtubeId: ep.id,
            slug: `${slugify(ep.title)}-${ep.id.slice(0, 6)}`,
            date: new Date(),
          },
        },
        { upsert: true, new: true },
      );
      sermonsUpserted++;
    }
  }

  // ── Standalone sermons ──
  for (const ep of data.standalone) {
    const speaker = extractSpeaker(ep.title);
    const dur = parseDuration(ep.duration);
    const service = classifyService(ep.title);
    const speakerPastor = findPastor(speaker);

    await Sermon.findOneAndUpdate(
      { youtubeId: ep.id },
      {
        $set: {
          title: ep.title,
          speaker,
          service,
          durationMin: dur,
          speakerPastor,
          series: null,
          status: PublishStatus.PUBLISHED,
        },
        $setOnInsert: {
          youtubeId: ep.id,
          slug: `${slugify(ep.title)}-${ep.id.slice(0, 6)}`,
          date: new Date(),
        },
      },
      { upsert: true, new: true },
    );
    sermonsUpserted++;
  }

  console.log(
    `Done — ${seriesUpserted} series, ${sermonsUpserted} sermons upserted.`,
  );
  await disconnect();
}

main().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await disconnect().catch(() => undefined);
  process.exit(1);
});
