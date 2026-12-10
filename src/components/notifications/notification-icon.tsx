import {
  AtSign,
  Banknote,
  Bell,
  CircleCheck,
  CalendarClock,
  ClipboardCheck,
  Clock,
  Eye,
  FileSignature,
  FileText,
  FileX,
  Hand,
  HeartPulse,
  MessageSquare,
  RefreshCw,
  Share2,
  TriangleAlert,
  UserMinus,
  UserPlus,
  type LucideIcon,
} from "lucide-react";

// One glyph per kind of notification, so the list can be scanned by shape.
const ICONS: Record<string, LucideIcon> = {
  TASK_ASSIGNED: ClipboardCheck,
  TASK_REASSIGNED: ClipboardCheck,
  WORK_TASK_ASSIGNED: ClipboardCheck,
  WORK_TASK_REQUESTED: ClipboardCheck,
  TASK_REVIEW_REQUESTED: Eye,
  TASK_STATUS_CHANGED: RefreshCw,
  APPLICATION_STATUS_CHANGED: RefreshCw,
  APPLICATION_SHARED: Share2,
  MENTIONED: AtSign,
  WORK_TASK_COMMENTED: MessageSquare,
  EOD_COMMENTED: MessageSquare,
  WORK_TASK_URGENT: TriangleAlert,
  WORK_TASK_NUDGED: Hand,
  WORK_TASK_COMPLETED: CircleCheck,
  INVOICE_PAID: Banknote,
  PAYROLL_PAID: Banknote,
  PAYROLL_PROBLEM_REPORTED: TriangleAlert,
  LEAD_BOOKED: UserPlus,
  LEAD_CANCELED: UserMinus,
  MEETING_REMINDER: CalendarClock,
  ENVELOPE_COMPLETED: FileSignature,
  ENVELOPE_DECLINED: FileX,
  CARE_RECIPIENT_ASSIGNED: HeartPulse,
  CARE_INCIDENT_REPORTED: HeartPulse,
  EOD_REMINDER: Clock,
  FORM_SUBMITTED: FileText,
};

export function NotificationIcon({ type, className }: { type: string; className?: string }) {
  const Icon = ICONS[type] ?? Bell;
  return <Icon className={className} aria-hidden />;
}
