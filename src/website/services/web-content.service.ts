import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { GroupType } from '../../common/enums/group-types.enum';
import { MembershipStatus } from '../../common/enums/member-status.enum';
import { Group, GroupDocument } from '../../groups/schemas/group.schema';
import { Member, MemberDocument } from '../../members/schemas/member.schema';
import {
  FaqPage,
  SnippetKind,
  WebDevotional,
  WebDevotionalDocument,
  WebFaq,
  WebFaqDocument,
  WebPastor,
  WebPastorDocument,
  WebSnippet,
  WebSnippetDocument,
  WebTestimony,
  WebTestimonyDocument,
} from '../schemas/web-content.schema';
import { publishedFilter } from '../schemas/publishing';
import { orNull, publicBranch } from '../utils/public-shape.util';
import { ContentStore } from './content-store';

const ORDER = { order: 1 as const, _id: 1 as const };

/** Devotionals, pastors, testimonies, snippets and FAQs. */
@Injectable()
export class WebContentService {
  readonly devotionals: ContentStore<WebDevotional>;
  readonly pastors: ContentStore<WebPastor>;
  readonly testimonies: ContentStore<WebTestimony>;
  readonly snippets: ContentStore<WebSnippet>;
  readonly faqs: ContentStore<WebFaq>;

  constructor(
    @InjectModel(WebDevotional.name)
    private readonly devotionalModel: Model<WebDevotionalDocument>,
    @InjectModel(WebPastor.name)
    private readonly pastorModel: Model<WebPastorDocument>,
    @InjectModel(WebTestimony.name)
    private readonly testimonyModel: Model<WebTestimonyDocument>,
    @InjectModel(WebSnippet.name)
    private readonly snippetModel: Model<WebSnippetDocument>,
    @InjectModel(WebFaq.name)
    private readonly faqModel: Model<WebFaqDocument>,
    @InjectModel(Group.name)
    private readonly groupModel: Model<GroupDocument>,
    @InjectModel(Member.name)
    private readonly memberModel: Model<MemberDocument>,
  ) {
    this.devotionals = new ContentStore<WebDevotional>(devotionalModel, {
      searchFields: ['title'],
      sort: { date: -1 },
    });
    this.pastors = new ContentStore<WebPastor>(pastorModel, {
      searchFields: ['name', 'role'],
      sort: ORDER,
    });
    this.testimonies = new ContentStore<WebTestimony>(testimonyModel, {
      searchFields: ['name', 'body'],
      sort: ORDER,
    });
    this.snippets = new ContentStore<WebSnippet>(snippetModel, {
      searchFields: ['name', 'body'],
      sort: { kind: 1, ...ORDER },
    });
    this.faqs = new ContentStore<WebFaq>(faqModel, {
      searchFields: ['question', 'body'],
      sort: { page: 1, ...ORDER },
    });
  }

  async publicDevotionals(limit = 3) {
    const docs = await this.devotionalModel
      .find(publishedFilter<WebDevotional>())
      .sort({ date: -1, _id: -1 })
      .limit(limit)
      .lean()
      .exec();
    return docs.map((d) => ({
      _id: d._id,
      title: d.title,
      date: d.date,
      url: orNull(d.url),
      audioUrl: orNull(d.audioUrl),
      excerpt: orNull(d.excerpt),
    }));
  }

  async publicPastors() {
    const docs = await this.pastorModel
      .find(publishedFilter<WebPastor>())
      .sort(ORDER)
      .populate('branch', 'slug name')
      .lean()
      .exec();
    if (docs.length) {
      return docs.map((d) => ({
        _id: d._id,
        name: d.name,
        role: d.role,
        bio: orNull(d.bio),
        photoUrl: orNull(d.photoUrl),
        photoAlt: orNull(d.photoAlt),
        branch: publicBranch(d.branch as never),
      }));
    }

    const statusOrder = [
      MembershipStatus.SENIOR_PASTOR,
      MembershipStatus.CAMPUS_PASTOR,
      MembershipStatus.PASTOR,
    ];
    const members = await this.memberModel
      .find({
        isActive: true,
        membershipStatus: { $in: statusOrder },
      })
      .populate('branch', 'slug name')
      .lean()
      .exec();

    const roleLabel: Record<string, string> = {
      [MembershipStatus.SENIOR_PASTOR]: 'Senior Pastor',
      [MembershipStatus.CAMPUS_PASTOR]: 'Campus Pastor',
      [MembershipStatus.PASTOR]: 'Pastor',
    };

    return members
      .sort(
        (a, b) =>
          statusOrder.indexOf(a.membershipStatus) -
          statusOrder.indexOf(b.membershipStatus),
      )
      .map((m) => ({
        _id: m._id,
        name: `${m.firstName} ${m.lastName}`,
        role: roleLabel[m.membershipStatus] ?? m.membershipStatus,
        bio: orNull((m as any).bio),
        photoUrl: orNull(m.profilePicture),
        photoAlt: null,
        branch: publicBranch(m.branch as never),
      }));
  }

  async publicTestimonies() {
    const docs = await this.testimonyModel
      .find({ ...publishedFilter<WebTestimony>(), approved: true })
      .sort(ORDER)
      .limit(50)
      .populate('branch', 'slug name')
      .lean()
      .exec();
    return docs.map((d) => ({
      _id: d._id,
      name: d.name,
      body: d.body,
      imageUrl: orNull(d.imageUrl),
      branch: publicBranch(d.branch as never),
    }));
  }

  async publicSnippets(kind: SnippetKind) {
    const docs = await this.snippetModel
      .find({ ...publishedFilter<WebSnippet>(), kind })
      .sort(ORDER)
      .lean()
      .exec();
    return docs.map((d) => ({
      _id: d._id,
      kind: d.kind,
      name: d.name,
      body: d.body,
    }));
  }

  async publicFaqs(page: FaqPage) {
    const docs = await this.faqModel
      .find({ ...publishedFilter<WebFaq>(), page })
      .sort(ORDER)
      .lean()
      .exec();
    return docs.map((d) => ({
      _id: d._id,
      question: d.question,
      body: d.body,
    }));
  }

  /** Deduplicated active units visible on the website. */
  async publicUnits() {
    const docs = await this.groupModel
      .find({ type: GroupType.UNIT, isActive: true, showOnWebsite: { $ne: false } })
      .sort({ name: 1 })
      .select('name description')
      .lean()
      .exec();
    const seen = new Set<string>();
    return docs.reduce<{ _id: unknown; name: string; body: string }[]>(
      (acc, d) => {
        const key = d.name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          acc.push({ _id: d._id, name: d.name, body: d.description ?? '' });
        }
        return acc;
      },
      [],
    );
  }

  /** Districts + groups flagged as tribe groups (e.g. Bamboos, Pillars). */
  async publicTribeGroups() {
    const docs = await this.groupModel
      .find({
        isActive: true,
        $or: [{ type: GroupType.DISTRICT }, { isTribeGroup: true }],
      })
      .sort({ name: 1 })
      .select('name description')
      .lean()
      .exec();
    const seen = new Set<string>();
    return docs.reduce<{ _id: unknown; name: string; body: string }[]>(
      (acc, d) => {
        const key = d.name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          acc.push({ _id: d._id, name: d.name, body: d.description ?? '' });
        }
        return acc;
      },
      [],
    );
  }
}
