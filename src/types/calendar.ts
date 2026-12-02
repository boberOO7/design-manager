import type { TaskTimeBlock } from "@/lib/task-work-timeline";
import type { Database } from "@/types/database.types";

export const CALENDAR_EVENT_TYPES = ["general", "meeting", "interview", "site_visit", "business_trip", "presentation", "internal_review", "work_makeup"] as const;
export const CALENDAR_TIME_FORMATS = ["24h", "12h"] as const;
export const CALENDAR_EVENT_INVITATION_STATUSES = ["pending", "accepted", "declined"] as const;
export const TIME_OFF_REQUEST_TYPES = ["vacation", "day_off", "medical_appointment", "sick_leave", "other"] as const;
export const TIME_OFF_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];
export type CalendarTimeFormat = (typeof CALENDAR_TIME_FORMATS)[number];
export type MeetingMode = "offline" | "online";

export function normalizeMeetingMode(value: string | null): MeetingMode | null {
  return value === "offline" || value === "online" ? value : null;
}
export type CalendarEventInvitationStatus = (typeof CALENDAR_EVENT_INVITATION_STATUSES)[number];
export type TimeOffRequestType = (typeof TIME_OFF_REQUEST_TYPES)[number];
export type TimeOffStatus = (typeof TIME_OFF_STATUSES)[number];
export type CalendarView = "month" | "week" | "day" | "agenda";
export type { RecurrenceRule } from "@/lib/calendar-recurrence";

export type CalendarProject = Pick<Database["public"]["Tables"]["projects"]["Row"], "id" | "name" | "project_code" | "client_name" | "status" | "city" | "country_code">;
export type CalendarPerson = Pick<Database["public"]["Tables"]["profiles"]["Row"], "id" | "full_name" | "job_title" | "avatar_url"> & { projectIds: string[]; systemRole?: "admin" | "employee" };
export type CalendarEventInvitee = CalendarPerson & { inviteId: string; status: CalendarEventInvitationStatus };
export type CalendarCompensation = { requiredMinutes: number; compensatedMinutes: number; remainingMinutes: number };
export type CalendarCompensableDayOff = { id: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null; allDay: boolean; remainingMinutes: number };

type CalendarBase = {
  key: string;
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  projectId: string | null;
  personIds: string[];
};

type CalendarTimeOffSubject = {
  subjectUserId: string;
  subjectName: string;
};

type CalendarSystemMember = {
  userId: string;
  fullName: string;
  avatarUrl: string | null;
};

export type CalendarItem =
  | (CalendarBase & {
      source: "calendar_event";
      eventType: CalendarEventType;
      startsAt: string;
      endsAt: string;
      description: string | null;
      location: string | null;
      meetingUrl: string | null;
      meetingMode: MeetingMode | null;
      recurrenceRule?: import("@/lib/calendar-recurrence").RecurrenceRule | null;
      seriesId?: string | null;
      occurrenceStart?: string | null;
      compensatesTimeOffRequestId?: string | null;
      compensationDayOff?: CalendarCompensableDayOff | null;
      recruitingCycleId?: string | null;
      candidateId?: string | null;
      assigneeId?: string | null;
      assignee?: CalendarPerson | null;
      participants: CalendarPerson[];
      project: { id: string; name: string } | null;
      organizer: CalendarPerson;
      invitees: CalendarEventInvitee[];
    })
  | (CalendarBase & {
      source: "project_deadline";
      project: { id: string; name: string; clientName: string | null; status: string };
    })
  | (CalendarBase & {
      source: "task_deadline";
      task: {
        id: string;
        projectId: string;
        projectName: string;
        description: string | null;
        status: string;
        priority: string;
        assigneeId: string;
        assigneeName: string;
      };
    })
  | (CalendarBase & {
      source: "work_log_entry";
      activityKind: "task" | "review";
      minutes: number;
      taskId: string;
      projectName: string;
      userId: string;
    } & ({ allDay: true; startsAt?: never; endsAt?: never } | ({ allDay: false } & TaskTimeBlock)))
  | (CalendarBase & TaskTimeBlock & {
      source: "task_plan_slot";
      allDay: false;
      taskId: string;
      projectName: string;
      userId: string;
      minutes: number;
    })
  | (CalendarBase & {
      source: "crm_interview";
      startsAt: string;
      endsAt: string;
      candidateId: string;
      responsibleAdminId: string | null;
    })
  | (CalendarBase & {
      source: "crm_follow_up";
      startsAt: string;
      endsAt: string;
      responsibleAdminId: string | null;
    })
  | (CalendarBase & CalendarTimeOffSubject & {
      source: "time_off";
      startTime: string | null;
      endTime: string | null;
    })
  | (CalendarBase & CalendarTimeOffSubject & {
      source: "time_off_request_admin";
      requestType: TimeOffRequestType;
      status: TimeOffStatus;
      startTime: string | null;
      endTime: string | null;
      privateNote: string | null;
      reviewNote: string | null;
      reviewedBy: string | null;
      reviewedAt: string | null;
      isOwn: boolean;
      compensation?: CalendarCompensation | null;
    })
  | (CalendarBase & {
      source: "birthday";
      member: CalendarSystemMember;
    })
  | (CalendarBase & {
      source: "team_anniversary";
      member: CalendarSystemMember;
      anniversaryYears: number;
    })
  | (CalendarBase & {
      source: "salary_payment";
      member: CalendarSystemMember;
    })
  | (CalendarBase & {
      source: "studio_day_off";
      note: string | null;
    });

export type CalendarFilters = {
  events: boolean;
  projectDeadlines: boolean;
  taskDeadlines: boolean;
  loggedWork: boolean;
  plannedWork: boolean;
  ownTasks: boolean;
  otherTasks: boolean;
  timeOff: boolean;
  birthdays: boolean;
  teamAnniversaries: boolean;
  salaryPayments: boolean;
  studioDaysOff: boolean;
  projectId: string;
  personId: string;
  mine: boolean;
};

export type CalendarInterviewCandidate = Pick<Database["public"]["Tables"]["crm_recruiting_cycles"]["Row"], "id"> & {
  eventId: string | null;
  candidate: Pick<Database["public"]["Tables"]["crm_candidates"]["Row"], "id" | "full_name">;
};

export type CalendarPageData = {
  interviewCandidates?: CalendarInterviewCandidate[];
  items: CalendarItem[];
  projects: CalendarProject[];
  people: CalendarPerson[];
  currentUserId: string;
  isAdmin: boolean;
  vacationVisibleToEmployees: boolean;
  pendingCount: number;
  rangeStart: string;
  rangeEnd: string;
  today: string;
  compensableDayOffs: CalendarCompensableDayOff[];
  timeFormat: CalendarTimeFormat;
  timeZone: string;
};

export type CalendarCoreData = Omit<CalendarPageData, "projects" | "people">;
export type CalendarDataStreams = {
  data: Promise<CalendarCoreData>;
  preferences: Promise<Pick<CalendarCoreData, "timeFormat" | "timeZone">>;
  projects: Promise<CalendarProject[]>;
  people: Promise<CalendarPerson[]>;
};
