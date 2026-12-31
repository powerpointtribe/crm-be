import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type SessionAttendanceDocument = SessionAttendance & Document & { _id: Types.ObjectId };

// Attendance status for a session
export enum SessionAttendanceStatus {
  PRESENT = 'present',
  LATE = 'late',
  // Joined a live session but hasn't yet reached the watch-time threshold —
  // a transient live-only state. At finalize it resolves to present/late (if
  // the threshold was met) or absent.
  ATTENDING = 'attending',
  ABSENT = 'absent',
  EXCUSED = 'excused',
}

// Learning objective completion tracking
export interface ObjectiveCompletion {
  objectiveId: string;
  completed: boolean;
  completedAt?: Date;
  notes?: string;
}

// Assessment result for a session
export interface AssessmentResult {
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  attemptNumber: number;
  submittedAt: Date;
  feedback?: string;
}

@Schema({
  timestamps: true,
  versionKey: false,
})
export class SessionAttendance {
  // References
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Event', required: true })
  event: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'EventSession', required: true })
  session: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'EventRegistration', required: true })
  registration: Types.ObjectId;

  // Optional: global events (isGlobal) are not scoped to a branch.
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: false })
  branch?: Types.ObjectId;

  // Optional member reference (for member attendees)
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  member?: Types.ObjectId;

  // Attendance Status
  @Prop({
    type: String,
    enum: Object.values(SessionAttendanceStatus),
    default: SessionAttendanceStatus.ABSENT,
  })
  status: SessionAttendanceStatus;

  // Check-in/Check-out Times
  @Prop({ type: Date })
  checkInTime?: Date;

  @Prop({ type: Date })
  checkOutTime?: Date;

  // Duration tracking (in minutes). `attendedMinutes` is total watch-time
  // (live + replay); `liveMinutes` is only the portion watched during the
  // session's live window. Live attendance (status present/late) is derived
  // from liveMinutes; "watched" attendance from the total.
  @Prop({ type: Number })
  attendedMinutes?: number;

  @Prop({ type: Number, default: 0 })
  liveMinutes: number;

  // Minutes from the Zoom participant report — a cross-check against the
  // platform heartbeat (`liveMinutes`), set when attendance is synced from Zoom.
  @Prop({ type: Number, default: 0 })
  zoomMinutes: number;

  // Set when the platform heartbeat and the Zoom report disagree (one marks the
  // learner present, the other doesn't) — flagged for the facilitator to review.
  @Prop({ type: String })
  attendanceDiscrepancy?: string;

  // The facilitator reviewed a flagged discrepancy and reconciled/closed it —
  // it's then dropped from the flagged list (the discrepancy text is kept).
  @Prop({ type: Boolean, default: false })
  discrepancyResolved?: boolean;

  @Prop({ type: Date })
  discrepancyResolvedAt?: Date;

  // Which player the learner was routed to for this session. Once Zoom nears
  // its live capacity, new viewers are pinned to 'youtube' (the simulcast) —
  // their attendance still comes from the heartbeat, and they're NOT expected
  // in the Zoom report, so the sync must not flag them as a discrepancy.
  @Prop({ type: String, enum: ['zoom', 'youtube'] })
  watchSource?: 'zoom' | 'youtube';

  // A facilitator set this status by hand — the automated writers (heartbeat,
  // Zoom sync, finalize) then leave the status alone so the override sticks.
  @Prop({ type: Boolean, default: false })
  statusManual?: boolean;

  @Prop({ type: Date })
  statusManualAt?: Date;

  // True once total watch-time passes the threshold — the learner engaged with
  // the session content, whether live or via the replay.
  @Prop({ type: Boolean, default: false })
  watched: boolean;

  // Number of separate viewing sessions (views) — a session engagement metric.
  @Prop({ type: Number, default: 0 })
  watchCount: number;

  // Late arrival tracking
  @Prop({ type: Number, default: 0 })
  lateByMinutes: number;

  // Server timestamp of the last watch-heartbeat — used to cap each beat's
  // credit to the real wall-clock elapsed (so a client can't inflate minutes).
  @Prop({ type: Date })
  lastBeatAt?: Date;

  // Learning Objectives Completion
  @Prop({
    type: [
      {
        objectiveId: { type: String },
        completed: { type: Boolean, default: false },
        completedAt: { type: Date },
        notes: { type: String },
      },
    ],
    default: [],
  })
  objectivesCompletion: ObjectiveCompletion[];

  // Assessment Results (for sessions with assessments)
  @Prop({
    type: {
      score: { type: Number },
      maxScore: { type: Number },
      percentage: { type: Number },
      passed: { type: Boolean },
      attemptNumber: { type: Number, default: 1 },
      submittedAt: { type: Date },
      feedback: { type: String },
    },
  })
  assessmentResult?: AssessmentResult;

  // Participation tracking
  @Prop({
    type: {
      participated: { type: Boolean, default: false },
      participationNotes: { type: String },
      engagementLevel: { type: String, enum: ['low', 'medium', 'high'] },
    },
    default: { participated: false },
  })
  participation: {
    participated: boolean;
    participationNotes?: string;
    engagementLevel?: 'low' | 'medium' | 'high';
  };

  // Notes from facilitator
  @Prop({ trim: true })
  facilitatorNotes?: string;

  // Who recorded this attendance
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  recordedBy?: Types.ObjectId;

  @Prop({ type: Date })
  recordedAt?: Date;

  // Timestamps
  @Prop({ type: Date })
  createdAt: Date;

  @Prop({ type: Date })
  updatedAt: Date;
}

export const SessionAttendanceSchema = SchemaFactory.createForClass(SessionAttendance);

// Indexes
SessionAttendanceSchema.index({ event: 1 });
SessionAttendanceSchema.index({ session: 1 });
SessionAttendanceSchema.index({ registration: 1 });
SessionAttendanceSchema.index({ branch: 1 });
SessionAttendanceSchema.index({ member: 1 });
SessionAttendanceSchema.index({ status: 1 });
SessionAttendanceSchema.index({ session: 1, registration: 1 }, { unique: true });
SessionAttendanceSchema.index({ event: 1, member: 1 });
SessionAttendanceSchema.index({ 'assessmentResult.passed': 1 });
