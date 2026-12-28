import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { XMLParser } from 'fast-xml-parser';
import {
  WebSermon,
  WebSermonDocument,
  SermonService,
} from '../schemas/web-sermon.schema';
import { WebSeries, WebSeriesDocument } from '../schemas/web-series.schema';
import {
  WebDevotional,
  WebDevotionalDocument,
} from '../schemas/web-content.schema';
import { PublishStatus } from '../schemas/publishing';
import { slugify } from '../utils/text.util';
import { YoutubeService } from '../../youtube/youtube.service';

const YT_CHANNEL_ID = 'UCIKecvOHMGjmrWXKUzjw6Uw';
const YT_RSS = `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL_ID}`;
const MEDIUM_RSS = 'https://thepowerpointtribe.medium.com/feed';

@Injectable()
export class WebsiteSyncService {
  private readonly logger = new Logger(WebsiteSyncService.name);
  private readonly xml = new XMLParser({ ignoreAttributes: false });

  constructor(
    @InjectModel(WebSermon.name)
    private readonly sermonModel: Model<WebSermonDocument>,
    @InjectModel(WebSeries.name)
    private readonly seriesModel: Model<WebSeriesDocument>,
    @InjectModel(WebDevotional.name)
    private readonly devotionalModel: Model<WebDevotionalDocument>,
    private readonly youtube: YoutubeService,
  ) {}

  // ─── Cron: YouTube sermons daily at 6pm WAT (5pm UTC) ──────────────
  @Cron('0 17 * * *')
  async cronSyncSermons() {
    this.logger.log('Cron: syncing YouTube sermons');
    try {
      const result = await this.syncSermons();
      this.logger.log(`Cron done: ${result.added} new sermons`);
    } catch (err) {
      this.logger.error('Cron sermon sync failed', err);
    }
  }

  // ─── Cron: Medium devotionals every Monday 9am WAT (8am UTC) ───────
  @Cron('0 8 * * 1')
  async cronSyncDevotionals() {
    this.logger.log('Cron: syncing Medium devotionals');
    try {
      const result = await this.syncDevotionals();
      this.logger.log(`Cron done: ${result.added} new devotionals`);
    } catch (err) {
      this.logger.error('Cron devotional sync failed', err);
    }
  }

  // ─── YouTube sermon sync ───────────────────────────────────────────

  async syncSermons(): Promise<{ added: number; total: number }> {
    const res = await fetch(YT_RSS);
    if (!res.ok) throw new Error(`YouTube RSS returned ${res.status}`);
    const xml = await res.text();
    const parsed = this.xml.parse(xml);

    const entries = parsed?.feed?.entry;
    if (!entries || !Array.isArray(entries)) {
      return { added: 0, total: 0 };
    }

    // Collect new entries not yet in DB
    const newEntries: { videoId: string; title: string; published: Date }[] =
      [];
    for (const entry of entries) {
      const videoId =
        entry['yt:videoId'] || entry?.link?.['@_href']?.split('v=')[1];
      if (!videoId) continue;
      const exists = await this.sermonModel.exists({ youtubeId: videoId });
      if (exists) continue;
      newEntries.push({
        videoId,
        title: entry.title || '',
        published: entry.published ? new Date(entry.published) : new Date(),
      });
    }
    if (newEntries.length === 0) {
      const total = await this.sermonModel.countDocuments();
      return { added: 0, total };
    }

    // Fetch duration + live status from YouTube API
    const details = await this.youtube.getVideoDetails(
      newEntries.map((e) => e.videoId),
    );

    // Separate into teaching extracts (Videos tab) vs live broadcasts
    const teachings: typeof newEntries = [];
    const liveBroadcasts: typeof newEntries = [];
    for (const entry of newEntries) {
      const info = details.get(entry.videoId);
      if (!info) {
        // API didn't return info — skip (could be deleted/private)
        continue;
      }
      // Skip Shorts (≤60s) and short clips (<3min)
      if (info.durationSeconds <= 180) continue;
      if (info.isLiveBroadcast) {
        liveBroadcasts.push(entry);
      } else {
        teachings.push(entry);
      }
    }

    let added = 0;

    // Insert all teaching extracts
    for (const entry of teachings) {
      added += await this.insertSermon(entry);
    }

    // For live broadcasts, only insert if no teaching extract covers it.
    // Check by series+part first, then by title keywords for standalone sermons.
    for (const entry of liveBroadcasts) {
      const seriesInfo = this.detectSeries(entry.title);
      if (seriesInfo) {
        const seriesSlug = slugify(seriesInfo.name);
        const series = await this.seriesModel.findOne({ slug: seriesSlug });
        if (series && seriesInfo.part) {
          const teachingExists = await this.sermonModel.exists({
            series: series._id,
            partNumber: seriesInfo.part,
          });
          if (teachingExists) continue;
        }
      } else {
        // Standalone live broadcast — check if a teaching with similar title exists
        const keywords = this.extractTitleKeywords(entry.title);
        if (keywords && (await this.hasMatchingSermon(keywords))) continue;
      }
      added += await this.insertSermon(entry);
    }

    const total = await this.sermonModel.countDocuments();
    return { added, total };
  }

  private async insertSermon(entry: {
    videoId: string;
    title: string;
    published: Date;
  }): Promise<number> {
    const { videoId, title, published } = entry;
    const speaker = this.extractSpeaker(title);
    const service = this.classifyService(title, published);
    const seriesInfo = this.detectSeries(title);

    let seriesId: Types.ObjectId | null = null;
    let partNumber: number | undefined;

    if (seriesInfo) {
      const seriesSlug = slugify(seriesInfo.name);
      const series = await this.seriesModel.findOneAndUpdate(
        { slug: seriesSlug },
        {
          $set: { status: PublishStatus.PUBLISHED },
          $setOnInsert: {
            title: seriesInfo.name,
            slug: seriesSlug,
            speaker,
            startDate: published,
            description: '',
          },
        },
        { upsert: true, new: true },
      );
      seriesId = series._id;
      partNumber = seriesInfo.part;
    }

    await this.sermonModel.create({
      title,
      slug: `${slugify(title)}-${videoId.slice(0, 6)}`,
      youtubeId: videoId,
      date: published,
      speaker,
      service,
      series: seriesId,
      partNumber,
      thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
      status: PublishStatus.PUBLISHED,
    });
    return 1;
  }

  // ─── Bulk seed from YouTube video data ──────────────────────────────

  async bulkSeedSermons(
    videos: { id: string; title: string; date: string; thumbnail?: string }[],
  ): Promise<{ upserted: number; total: number }> {
    let upserted = 0;

    for (const v of videos) {
      const title = v.title;
      const published = new Date(v.date);
      const speaker = this.extractSpeaker(title);
      const service = this.classifyService(title, published);
      const seriesInfo = this.detectSeries(title);
      const thumb =
        v.thumbnail || `https://img.youtube.com/vi/${v.id}/hqdefault.jpg`;

      let seriesId: Types.ObjectId | null = null;
      let partNumber: number | undefined;

      if (seriesInfo) {
        const seriesSlug = slugify(seriesInfo.name);
        const series = await this.seriesModel.findOneAndUpdate(
          { slug: seriesSlug },
          {
            $set: { status: PublishStatus.PUBLISHED },
            $setOnInsert: {
              title: seriesInfo.name,
              slug: seriesSlug,
              speaker,
              startDate: published,
              description: '',
            },
          },
          { upsert: true, new: true },
        );
        seriesId = series._id;
        partNumber = seriesInfo.part;
      }

      await this.sermonModel.updateOne(
        { youtubeId: v.id },
        {
          $set: {
            title,
            speaker,
            service,
            date: published,
            thumbnailUrl: thumb,
            series: seriesId,
            partNumber,
            status: PublishStatus.PUBLISHED,
          },
          $setOnInsert: {
            youtubeId: v.id,
            slug: `${slugify(title)}-${v.id.slice(0, 6)}`,
          },
        },
        { upsert: true },
      );
      upserted++;
    }

    const total = await this.sermonModel.countDocuments();
    return { upserted, total };
  }

  // ─── Medium devotional sync ────────────────────────────────────────

  async syncDevotionals(): Promise<{ added: number; total: number }> {
    const res = await fetch(MEDIUM_RSS);
    if (!res.ok) throw new Error(`Medium RSS returned ${res.status}`);
    const xml = await res.text();
    const parsed = this.xml.parse(xml);

    const items = parsed?.rss?.channel?.item;
    if (!items) return { added: 0, total: 0 };
    const entries = Array.isArray(items) ? items : [items];

    let added = 0;
    for (const item of entries) {
      const url: string = item.link || item.guid || '';
      if (!url) continue;

      const exists = await this.devotionalModel.exists({ url });
      if (exists) continue;

      const title: string = item.title || '';
      const pubDate = item.pubDate ? new Date(item.pubDate) : new Date();

      const excerpt =
        typeof item['content:encoded'] === 'string'
          ? item['content:encoded']
              .replace(/<[^>]+>/g, '')
              .slice(0, 480)
              .trim()
          : '';

      await this.devotionalModel.create({
        title,
        date: pubDate,
        url,
        excerpt: excerpt || undefined,
        status: PublishStatus.PUBLISHED,
      });
      added++;
    }

    const total = await this.devotionalModel.countDocuments();
    return { added, total };
  }

  // ─── Helpers ───────────────────────────────────────────────────────

  /** Pull the main topic words from a title, stripping speaker/service labels. */
  private extractTitleKeywords(title: string): string | null {
    let t = title
      .replace(
        /\s*[\|–—-]\s*(?:Pastor|Pst|Apostle|Minister|Dr\.?).*$/i,
        '',
      )
      .replace(
        /\s*[\|–—-]\s*(?:Global Service|Full Service|Teaching|LIVE).*$/i,
        '',
      )
      .replace(/\((?:Teaching|Full Service|LIVE)\)/gi, '')
      .trim();
    if (t.length < 5) return null;
    // Escape regex special chars, build a case-insensitive search
    return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Check if a sermon already exists whose title matches the keyword pattern. */
  private async hasMatchingSermon(keywordPattern: string): Promise<boolean> {
    const match = await this.sermonModel.exists({
      title: { $regex: keywordPattern, $options: 'i' },
    });
    return !!match;
  }

  private extractSpeaker(title: string): string {
    const patterns = [
      /(?:Pastor|Apostle|Minister|Min\.|Dr\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/i,
    ];
    for (const p of patterns) {
      const m = title.match(p);
      if (m) return m[0].replace(/\s*\(.*$/, '').trim();
    }
    return 'Pastor Dami Oguntunde';
  }

  private classifyService(title: string, date?: Date): SermonService {
    const t = title.toLowerCase();

    // Resolve the service day in WAT (UTC+1)
    let day = -1;
    if (date) {
      const wat = new Date(date.getTime() + 60 * 60 * 1000);
      if (wat.getUTCHours() < 5) {
        wat.setUTCDate(wat.getUTCDate() - 1);
      }
      day = wat.getUTCDay(); // 0=Sun, 1=Mon, 4=Thu, 5=Fri
    }

    // Sunday/Monday → always sunday (specials on Sunday are still Sunday services)
    if (day === 0 || day === 1) return SermonService.SUNDAY;

    // Thursday/Friday → bible_study (title overrides below can still win for non-Sun/Thu days)
    if (day === 4 || day === 5) return SermonService.BIBLE_STUDY;

    // Title-based classification for other days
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
      t.includes('conference') ||
      t.includes('encounter') ||
      t.includes('special')
    )
      return SermonService.SPECIAL;

    return SermonService.SUNDAY;
  }

  private detectSeries(
    title: string,
  ): { name: string; part?: number } | null {
    const partMatches = [...title.matchAll(/(\d+)\.0\b/g)];
    if (partMatches.length === 0) return null;

    // Use the LAST N.0 as the main series number (handles double-series
    // like "Spirit of Prophecy 3.0 - The Holy Spirit 21.0")
    const lastMatch = partMatches[partMatches.length - 1];
    const part = parseInt(lastMatch[1], 10);
    const numberStr = lastMatch[0];

    // 1) Parenthesized series: "Title (Series Name N.0)"
    const parenMatch = title.match(/\(([^)]*?\d+\.0[^)]*)\)/);
    if (parenMatch) {
      let name = parenMatch[1].replace(/\s*\d+\.0\b.*$/, '').trim();
      name = this.cleanSeriesName(name);
      if (name.length > 2 && name.length < 80) return { name, part };
    }

    // Normalize " I " before speaker as "|"
    const normalized = title.replace(
      /\s+I\s+(?=Pastor|Pst|\(Teaching\))/gi,
      ' | ',
    );

    // 2) Pipe-separated: "Title | Series N.0 | Speaker"
    const pipeSegs = normalized.split(/\s*\|\s*/).map((s) => s.trim());
    if (pipeSegs.length >= 2) {
      const seriesSeg = pipeSegs.find((s) => s.includes(numberStr));
      if (seriesSeg) {
        const name = this.cleanSeriesName(
          this.extractSeriesFromSegment(seriesSeg, numberStr),
        );
        if (name.length > 2 && name.length < 80) return { name, part };
      }
    }

    // 3) Dash-separated: "Title - Series N.0 - Speaker"
    const dashSegs = normalized.split(/\s+-\s+/).map((s) => s.trim());
    if (dashSegs.length >= 2) {
      const seriesSeg = dashSegs.find((s) => s.includes(numberStr));
      if (seriesSeg) {
        const name = this.cleanSeriesName(
          this.extractSeriesFromSegment(seriesSeg, numberStr),
        );
        if (name.length > 2 && name.length < 80) return { name, part };
      }
    }

    // 4) Bare: "Series Name N.0"
    const escaped = numberStr.replace('.', '\\.');
    let raw = normalized
      .replace(new RegExp('\\s*' + escaped + '\\b.*$'), '')
      .trim();
    raw = this.extractSeriesFromSegment(raw + ' ' + numberStr, numberStr);
    raw = this.cleanSeriesName(raw);
    if (raw.length > 2 && raw.length < 80) return { name: raw, part };

    return null;
  }

  private extractSeriesFromSegment(
    segment: string,
    numberStr: string,
  ): string {
    const escaped = numberStr.replace('.', '\\.');
    let text = segment
      .replace(new RegExp('\\s*' + escaped + '\\b.*$'), '')
      .trim();

    // Split by sub-separators: " - ", " I " (capital I used as divider)
    const parts = text
      .split(/\s+-\s+|\s+I\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) return parts[parts.length - 1];

    // Bare hyphen between phrases: "Abraham-Fragrance Of Faith"
    const hyphenParts = text
      .split(/-/)
      .map((s) => s.trim())
      .filter((s) => s.length > 2);
    if (hyphenParts.length > 1) return hyphenParts[hyphenParts.length - 1];

    return text;
  }

  private cleanSeriesName(name: string): string {
    // Strip parenthesized abbreviation/acronym suffixes: "Web of Wisdom (WOW)"
    name = name.replace(/\s*\(\s*[A-Z][A-Za-z.\s]*\s*\)\s*$/i, '').trim();
    // Strip unbalanced parens/brackets
    name = name
      .replace(/\s*\((?:[^)]*$)/, '')
      .replace(/^[^(]*\)\s*/, '')
      .replace(/^[(\[]+\s*|\s*[)\]]+$/g, '')
      .trim();
    // Strip trailing "Series"
    name = name.replace(/\s+series$/i, '').trim();
    // Strip leading "Q&A" prefix
    name = name.replace(/^Q\s*&\s*A\s+/i, '').trim();

    // Abbreviation expansions
    if (/^TOTTs?$/i.test(name)) return 'Think on These Things';
    if (/^WOW$/i.test(name)) return 'Web of Wisdom';
    if (/^FOF$/i.test(name)) return 'Fragrance of Faith';
    if (/^LAW$/i.test(name)) return 'Love & Wisdom';

    // Alias merges and casing normalization
    if (/^think\s+on\s+these\s+things$/i.test(name))
      return 'Think on These Things';
    if (/^web\s+of\s+wisdom$/i.test(name)) return 'Web of Wisdom';
    if (/^fragrance\s+of\s+faith$/i.test(name)) return 'Fragrance of Faith';
    if (/^his\s+fragrance$/i.test(name)) return 'Fragrance of Faith';
    if (/the\s+holy\s+spirit/i.test(name)) return 'The Holy Spirit';
    if (/^(the\s+)?privilege\s+of\s+prayer$/i.test(name))
      return 'The Privilege of Prayer';
    if (/^advance\s+to\s+occupy$/i.test(name)) return 'Advance to Occupy';
    if (/^the\s+laws?\s+of\s+faith$/i.test(name))
      return 'The Laws of Faith';
    if (/^red\s+de[s]h$/i.test(name)) return 'Red Dish';
    if (/^red\s+dish$/i.test(name)) return 'Red Dish';
    if (/^faith\s+for\s+healing$/i.test(name)) return 'Faith for Healing';
    if (/^love\s+(?:&|and)\s+wisdom$/i.test(name)) return 'Love & Wisdom';
    if (/^the\s+mystery\s+of\s+generosity$/i.test(name))
      return 'The Mystery of Generosity';
    if (/^becoming\s+an\s+example$/i.test(name))
      return 'Becoming an Example';
    if (/^the\s+shield$/i.test(name)) return 'The Shield';
    if (/^l\s+triple\s+t$/i.test(name)) return 'L Triple T';
    if (/^s\.?a\.?u\.?c\.?e\.?\s*code$/i.test(name))
      return 'S.A.U.C.E Code';
    if (/^gems\s+from\s+acts$/i.test(name)) return 'Gems from Acts';

    return name;
  }
}
