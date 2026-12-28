import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Branch, BranchSchema } from '../branches/schemas/branch.schema';
import { Group, GroupSchema } from '../groups/schemas/group.schema';
import { Member, MemberSchema } from '../members/schemas/member.schema';
import { EmailTemplateSharedModule } from '../bulk-email/email-template-shared.module';
import { FirstTimersModule } from '../first-timers/first-timers.module';
import {
  FirstTimer,
  FirstTimerSchema,
} from '../first-timers/schemas/first-timer.schema';
import { NotificationsModule } from '../notifications/notifications.module';
import { RolesModule } from '../roles/roles.module';
import { WebsiteFormsController } from './controllers/website-forms.controller';
import { WebsiteInboxController } from './controllers/website-inbox.controller';
import {
  WebFormSubmission,
  WebFormSubmissionSchema,
  WebSubscription,
  WebSubscriptionSchema,
} from './schemas/web-form-submission.schema';
import { WebsiteFormsService } from './services/website-forms.service';
import { WebsiteInboxService } from './services/website-inbox.service';
import { WebsiteSummaryService } from './services/website-summary.service';
import { Event, EventSchema } from '../events/schemas/event.schema';
import {
  GivingAccount,
  GivingAccountSchema,
} from '../giving/schemas/giving.schemas';
import {
  LostItemClaim,
  LostItemClaimSchema,
} from '../lost-found/schemas/lost-item-claim.schema';
import {
  LostItem,
  LostItemSchema,
} from '../lost-found/schemas/lost-item.schema';
import { Order, OrderSchema } from '../store/schemas/order.schema';
import { WEBSITE_CONTENT_CONTROLLERS } from './controllers/website-content.controller';
import { WebsitePublicController } from './controllers/website-public.controller';
import { WebsiteSettingsController } from './controllers/website-settings.controller';
import { WebsiteSyncController } from './controllers/website-sync.controller';
import { WebsiteSyncService } from './services/website-sync.service';
import {
  WebDevotional,
  WebDevotionalSchema,
  WebFaq,
  WebFaqSchema,
  WebPastor,
  WebPastorSchema,
  WebSnippet,
  WebSnippetSchema,
  WebTestimony,
  WebTestimonySchema,
} from './schemas/web-content.schema';
import { WebSeries, WebSeriesSchema } from './schemas/web-series.schema';
import { WebSermon, WebSermonSchema } from './schemas/web-sermon.schema';
import {
  WebsiteSettings,
  WebsiteSettingsSchema,
} from './schemas/website-settings.schema';
import { WebContentService } from './services/web-content.service';
import { WebsiteAccessService } from './services/website-access.service';
import { WebsiteSettingsService } from './services/website-settings.service';
import { WebSermonsService } from './services/sermons.service';
import { LiveCheckService } from './services/live-check.service';
import { YoutubeModule } from '../youtube/youtube.module';

export const WEBSITE_MODELS = [
  { name: WebsiteSettings.name, schema: WebsiteSettingsSchema },
  { name: WebSermon.name, schema: WebSermonSchema },
  { name: WebSeries.name, schema: WebSeriesSchema },
  { name: WebDevotional.name, schema: WebDevotionalSchema },
  { name: WebPastor.name, schema: WebPastorSchema },
  { name: WebTestimony.name, schema: WebTestimonySchema },
  { name: WebSnippet.name, schema: WebSnippetSchema },
  { name: WebFaq.name, schema: WebFaqSchema },
  { name: WebFormSubmission.name, schema: WebFormSubmissionSchema },
  { name: WebSubscription.name, schema: WebSubscriptionSchema },
];

/** Content and inbox for the public website (powerpointtribe site). */
@Module({
  imports: [
    RolesModule,
    FirstTimersModule,
    NotificationsModule,
    EmailTemplateSharedModule,
    YoutubeModule,
    MongooseModule.forFeature([
      ...WEBSITE_MODELS,
      { name: Branch.name, schema: BranchSchema },
      // Read-only: match an existing first-timer for "plan a visit".
      { name: FirstTimer.name, schema: FirstTimerSchema },
      // Read-only: counted by GET /website/summary.
      { name: Event.name, schema: EventSchema },
      { name: LostItem.name, schema: LostItemSchema },
      { name: LostItemClaim.name, schema: LostItemClaimSchema },
      { name: GivingAccount.name, schema: GivingAccountSchema },
      { name: Order.name, schema: OrderSchema },
      { name: Group.name, schema: GroupSchema },
      { name: Member.name, schema: MemberSchema },
    ]),
  ],
  controllers: [
    WebsitePublicController,
    WebsiteFormsController,
    WebsiteSettingsController,
    WebsiteInboxController,
    WebsiteSyncController,
    ...WEBSITE_CONTENT_CONTROLLERS,
  ],
  providers: [
    WebsiteSyncService,
    WebSermonsService,
    WebContentService,
    WebsiteSettingsService,
    WebsiteAccessService,
    LiveCheckService,
    WebsiteFormsService,
    WebsiteInboxService,
    WebsiteSummaryService,
    LiveCheckService,
  ],
  exports: [
    WebSermonsService,
    WebContentService,
    WebsiteSettingsService,
    WebsiteAccessService,
  ],
})
export class WebsiteModule {}
