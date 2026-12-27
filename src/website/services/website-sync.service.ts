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

    let added = 0;
    for (const entry of entries) {
      const videoId =
        entry['yt:videoId'] || entry?.link?.['@_href']?.split('v=')[1];
      if (!videoId) continue;

      const exists = await this.sermonModel.exists({ youtubeId: videoId });
      if (exists) continue;

      const title: string = entry.title || '';
      const published = entry.published
        ? new Date(entry.published)
        : new Date();
      const speaker = this.extractSpeaker(title);
      const service = this.classifyService(title);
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
        status: PublishStatus.PUBLISHED,
      });
      added++;
    }

    const total = await this.sermonModel.countDocuments();
    return { added, total };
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
      const service = this.classifyService(title);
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

  private classifyService(title: string): SermonService {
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
      t.includes('lbs') ||
      t.includes('summit') ||
      t.includes('special')
    )
      return SermonService.SPECIAL;
    return SermonService.SUNDAY;
  }

  private detectSeries(
    title: string,
  ): { name: string; part?: number } | null {
    const patterns = [
      /^(.+?)\s*\|\s*(.+?)\s*\|/,
      /^(.+?)\s+(\d+)\.0\b/,
    ];

    for (const p of patterns) {
      const m = title.match(p);
      if (m) {
        const partMatch = title.match(/(\d+)\.0\b/);
        const part = partMatch ? parseInt(partMatch[1], 10) : undefined;
        const seriesName = m[1].trim();
        if (seriesName.length > 3 && seriesName.length < 80) {
          return { name: seriesName, part };
        }
      }
    }
    return null;
  }
}
