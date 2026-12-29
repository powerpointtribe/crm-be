import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../roles/guards/permission.guard';
import { RequirePermission } from '../../roles/decorators/require-permission.decorator';
import { WebsitePermission } from '../permissions';
import { WebsiteSyncService } from '../services/website-sync.service';

@ApiTags('Website Sync')
@Controller('website/sync')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class WebsiteSyncController {
  constructor(private readonly syncService: WebsiteSyncService) {}

  @Post('sermons')
  @RequirePermission(WebsitePermission.SYNC_CONTENT)
  @ApiOperation({ summary: 'Fetch new sermons from YouTube' })
  async syncSermons() {
    const result = await this.syncService.syncSermons();
    return {
      success: true,
      message: `Synced ${result.added} new sermons (${result.total} total)`,
      data: result,
    };
  }

  @Post('sermons/bulk')
  @RequirePermission(WebsitePermission.SYNC_CONTENT)
  @ApiOperation({ summary: 'Bulk upsert sermons from YouTube video data' })
  async bulkSeedSermons(
    @Body() body: { videos: { id: string; title: string; date: string; thumbnail?: string }[] },
  ) {
    const result = await this.syncService.bulkSeedSermons(body.videos);
    return {
      success: true,
      message: `Upserted ${result.upserted} sermons (${result.total} total)`,
      data: result,
    };
  }

  @Post('devotionals')
  @RequirePermission(WebsitePermission.SYNC_CONTENT)
  @ApiOperation({ summary: 'Fetch new devotionals from Medium' })
  async syncDevotionals() {
    const result = await this.syncService.syncDevotionals();
    return {
      success: true,
      message: `Synced ${result.added} new devotionals (${result.total} total)`,
      data: result,
    };
  }
}
