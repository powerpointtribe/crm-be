import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';

export type ServiceScheduleDocument = ServiceSchedule & Document;

export enum ScheduleScope {
  GLOBAL = 'global',
  BRANCH = 'branch',
  GROUP = 'group',
}

export enum ScheduleStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum ScheduleFrequency {
  WEEKLY = 'weekly',
  BIWEEKLY = 'biweekly',
  MONTHLY_FIRST = 'monthly_first',
  MONTHLY_SECOND = 'monthly_second',
  MONTHLY_THIRD = 'monthly_third',
  MONTHLY_FOURTH = 'monthly_fourth',
  MONTHLY_LAST = 'monthly_last',
}

export enum DayOfWeek {
  SUNDAY = 'sunday',
  MONDAY = 'monday',
  TUESDAY = 'tuesday',
  WEDNESDAY = 'wednesday',
  THURSDAY = 'thursday',
  FRIDAY = 'friday',
  SATURDAY = 'saturday',
}

const DAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

@Schema({ timestamps: true, versionKey: false })
export class ServiceSchedule {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({
    type: String,
    enum: Object.values(ScheduleScope),
    required: true,
  })
  scope: ScheduleScope;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', index: true })
  branch?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Group', index: true })
  group?: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(DayOfWeek),
    required: true,
  })
  dayOfWeek: DayOfWeek;

  @Prop({ required: true })
  time: string; // "21:00", "18:30"

  @Prop({
    type: String,
    enum: Object.values(ScheduleFrequency),
    required: true,
  })
  frequency: ScheduleFrequency;

  @Prop({ default: 48, min: 1, max: 168 })
  attendanceWindowHours: number;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({
    type: String,
    enum: Object.values(ScheduleStatus),
    default: ScheduleStatus.APPROVED,
  })
  status: ScheduleStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  createdBy?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  proposedBy?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  approvedBy?: Types.ObjectId;

  @Prop({ trim: true })
  rejectionReason?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const ServiceScheduleSchema =
  SchemaFactory.createForClass(ServiceSchedule);

ServiceScheduleSchema.index({ scope: 1, isActive: 1 });
ServiceScheduleSchema.index({ branch: 1, isActive: 1 });
ServiceScheduleSchema.index({ group: 1, isActive: 1 });
ServiceScheduleSchema.index({ status: 1, isActive: 1 });
ServiceScheduleSchema.index({ proposedBy: 1 });

/**
 * Compute the most recent occurrence of a schedule relative to `now`.
 * Returns the Date of that occurrence (at the schedule's time),
 * or null if the schedule doesn't match (e.g. biweekly off-week — not enforced here).
 */
export function getLastOccurrence(
  schedule: ServiceSchedule,
  now: Date = new Date(),
): Date | null {
  const targetDay = DAY_INDEX[schedule.dayOfWeek];
  if (targetDay === undefined) return null;

  const [hours, minutes] = schedule.time.split(':').map(Number);

  if (schedule.frequency === ScheduleFrequency.WEEKLY || schedule.frequency === ScheduleFrequency.BIWEEKLY) {
    // Find the most recent occurrence of this day-of-week at the given time
    const candidate = new Date(now);
    candidate.setHours(hours, minutes, 0, 0);

    const currentDay = now.getDay();
    let daysDiff = currentDay - targetDay;
    if (daysDiff < 0) daysDiff += 7;
    // If same day but time hasn't passed yet, go back a week
    if (daysDiff === 0 && candidate > now) daysDiff = 7;

    candidate.setDate(candidate.getDate() - daysDiff);
    return candidate;
  }

  // Monthly frequencies — find the Nth occurrence of dayOfWeek in the current/previous month
  const freq = schedule.frequency;
  const weekNum = freq === ScheduleFrequency.MONTHLY_FIRST ? 1
    : freq === ScheduleFrequency.MONTHLY_SECOND ? 2
    : freq === ScheduleFrequency.MONTHLY_THIRD ? 3
    : freq === ScheduleFrequency.MONTHLY_FOURTH ? 4
    : -1; // MONTHLY_LAST

  const findNthDayInMonth = (year: number, month: number): Date | null => {
    if (weekNum === -1) {
      // Last occurrence of dayOfWeek in the month
      const lastDay = new Date(year, month + 1, 0); // last day of month
      let d = lastDay.getDate();
      while (d > 0) {
        const dt = new Date(year, month, d, hours, minutes, 0, 0);
        if (dt.getDay() === targetDay) return dt;
        d--;
      }
      return null;
    }
    // Nth occurrence
    let count = 0;
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(year, month, d, hours, minutes, 0, 0);
      if (dt.getMonth() !== month) break;
      if (dt.getDay() === targetDay) {
        count++;
        if (count === weekNum) return dt;
      }
    }
    return null;
  };

  // Try current month first
  let result = findNthDayInMonth(now.getFullYear(), now.getMonth());
  if (result && result <= now) return result;

  // Fall back to previous month
  const prevMonth = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
  const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  result = findNthDayInMonth(prevYear, prevMonth);
  return result;
}
