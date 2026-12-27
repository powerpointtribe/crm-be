import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { YoutubeService, YouTubeLiveStatus } from '../../youtube/youtube.service';

@Injectable()
export class LiveCheckService {
  private readonly logger = new Logger(LiveCheckService.name);
  private readonly channelId: string;
  private liveStatus: { isLive: boolean; videoId: string | null } = {
    isLive: false,
    videoId: null,
  };
  private retryCount = 0;
  private extendedCount = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly MAX_RETRIES = 4;
  private static readonly RETRY_INTERVAL_MS = 5 * 60 * 1000;
  private static readonly MAX_EXTENDED = 6;
  private static readonly EXTENDED_INTERVAL_MS = 10 * 60 * 1000;

  constructor(
    private readonly youtube: YoutubeService,
    private readonly config: ConfigService,
  ) {
    this.channelId =
      this.config.get<string>('YOUTUBE_CHANNEL_ID') || '';
  }

  getLiveStatus() {
    return this.liveStatus;
  }

  // Sunday 9:05am WAT
  @Cron('0 5 9 * * 0', { timeZone: 'Africa/Lagos' })
  async onSundayMorning() {
    this.logger.log('Sunday live check triggered');
    await this.checkWithRetries();
  }

  // Thursday 6:30pm WAT
  @Cron('0 30 18 * * 4', { timeZone: 'Africa/Lagos' })
  async onThursdayEvening() {
    this.logger.log('Thursday live check triggered');
    await this.checkWithRetries();
  }

  private async checkWithRetries() {
    this.clearRetryTimer();
    this.retryCount = 0;
    this.extendedCount = 0;
    await this.doCheck();
  }

  private async doCheck() {
    if (!this.channelId) {
      this.logger.warn('YOUTUBE_CHANNEL_ID not set, skipping live check');
      return;
    }

    const result: YouTubeLiveStatus =
      await this.youtube.searchChannelLive(this.channelId);

    if (result.state === 'live' && result.videoId) {
      this.liveStatus = { isLive: true, videoId: result.videoId };
      this.logger.log(
        `Live stream found: ${result.videoId} — "${result.title}"`,
      );
      this.scheduleAutoExpiry();
      return;
    }

    this.retryCount++;
    if (this.retryCount <= LiveCheckService.MAX_RETRIES) {
      this.logger.log(
        `No live stream, retry ${this.retryCount}/${LiveCheckService.MAX_RETRIES} in 5 min`,
      );
      this.retryTimer = setTimeout(
        () => this.doCheck(),
        LiveCheckService.RETRY_INTERVAL_MS,
      );
    } else {
      this.logger.log('Initial retries exhausted, switching to extended checks');
      this.doExtendedCheck();
    }
  }

  private doExtendedCheck() {
    this.extendedCount++;
    if (this.extendedCount > LiveCheckService.MAX_EXTENDED) {
      this.logger.log('No live stream found after all extended checks');
      this.liveStatus = { isLive: false, videoId: null };
      return;
    }
    this.logger.log(
      `Extended check ${this.extendedCount}/${LiveCheckService.MAX_EXTENDED} in 10 min`,
    );
    this.retryTimer = setTimeout(async () => {
      const result = await this.youtube.searchChannelLive(this.channelId);
      if (result.state === 'live' && result.videoId) {
        this.liveStatus = { isLive: true, videoId: result.videoId };
        this.logger.log(
          `Live stream found on extended check: ${result.videoId}`,
        );
        this.scheduleAutoExpiry();
        return;
      }
      this.doExtendedCheck();
    }, LiveCheckService.EXTENDED_INTERVAL_MS);
  }

  private scheduleAutoExpiry() {
    this.clearRetryTimer();
    // Auto-clear live status after 4 hours
    this.retryTimer = setTimeout(
      () => {
        this.liveStatus = { isLive: false, videoId: null };
        this.logger.log('Live status auto-expired after 4 hours');
      },
      4 * 60 * 60 * 1000,
    );
  }

  private clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
