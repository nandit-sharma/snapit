export type UserRole = 'student' | 'staff' | 'admin';

export type ComplaintStatus =
  | 'submitted'
  | 'under_review'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'rejected';

export type ComplaintSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface AuthUser {
  id: string;
  auth_user_id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AIAnalysis {
  issue?: string;
  category?: string;
  description?: string;
  severity?: ComplaintSeverity;
  confidence?: number | null;
  agent_decisions?: {
    department?: string;
    routing_reason?: string;
    safety_flag?: boolean;
    requires_urgent_review?: boolean;
    human_review_required?: boolean;
  };
  _hitl_meta?: {
    original_prediction?: OriginalPrediction;
    model_name?: string;
    inference_time_ms?: number | null;
    token_verified?: boolean;
  };
}

export interface OriginalPrediction {
  issue?: string;
  category?: string;
  department_id?: string | null;
  department_name?: string;
  severity?: string;
  description?: string;
  confidence?: number | null;
}

export interface LocationItem {
  id: string;
  building: string;
  floor?: string | null;
  room?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
  block_id?: string | null;
  block_name?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  location_type?: 'block' | 'floor' | 'room' | 'zone';
  qr_code_slug?: string | null;
  boundary_geojson?: Record<string, unknown> | null;
  is_active?: boolean;
  complaint_count?: number;
  created_at?: string;
}

export interface CampusBlock {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  default_department_id?: string | null;
  default_department_name?: string | null;
  boundary_geojson?: {
    type: string;
    coordinates: number[][][];
  } | null;
  center_lat?: number | null;
  center_lng?: number | null;
  location_count?: number;
  created_at?: string;
}

export interface Complaint {
  id: string;
  user_id: string;
  userName?: string;
  userEmail?: string;
  department_id: string;
  department_name: string;
  location_id?: string | null;
  location?: LocationItem | null;
  location_label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  image_url: string;
  issue_type: string;
  description: string;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  ai_analysis?: AIAnalysis;
  sla_hours?: number;
  sla_due_at?: string | null;
  is_overdue?: boolean;
  hours_open?: number | null;
  resolution_evidence_url?: string | null;
  resolution_evidence_note?: string | null;
  inference_time_ms?: number | null;
  model_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ComplaintHistoryItem {
  id: string;
  complaint_id: string;
  old_status?: string;
  new_status?: string;
  status?: string;
  comment?: string | null;
  attachment_url?: string | null;
  updated_by?: string;
  actor_name?: string;
  actor_role?: string;
  created_at: string;
}

export interface DepartmentStats {
  id: string;
  name: string;
  description: string;
  sla_hours?: number | null;
  total_complaints: number;
  pending: number;
  in_progress: number;
  resolved: number;
  rejected: number;
  active_workload: number;
  critical_open: number;
  high_open: number;
  overdue: number;
  resolution_rate_pct: number;
  avg_resolution_hours: number | null;
  median_resolution_hours: number | null;
  resolved_sample_count: number;
  ai_routing_accuracy_pct: number | null;
  ai_routing_sample: number;
}

export interface DashboardData {
  generated_at: string;
  settings_persisted: boolean;
  summary: {
    total: number;
    pending: number;
    in_progress: number;
    resolved: number;
    rejected: number;
    critical: number;
    critical_open: number;
    overdue: number;
    pending_feedback: number;
    resolution_rate_pct: number;
    geolocated_count: number;
  };
  trends: Array<{
    date: string;
    submitted: number;
    resolved: number;
    critical: number;
  }>;
  status_breakdown: Array<{ status: string; count: number }>;
  severity_breakdown: Array<{ severity: string; count: number }>;
  department_stats: DepartmentStats[];
  recent_activities: Array<{
    id: string;
    type: 'status_update' | 'complaint_created';
    complaint_id: string;
    issue_type: string;
    department_name: string;
    old_status: string | null;
    new_status: string;
    comment: string | null;
    actor_name: string;
    severity: ComplaintSeverity | null;
    created_at: string;
  }>;
}

export interface MapMarker {
  id: string;
  issue_type: string;
  description: string;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  department_id: string;
  department_name: string;
  image_url: string;
  latitude: number;
  longitude: number;
  location_label?: string | null;
  userName?: string;
  created_at: string;
  is_overdue: boolean;
}

export interface MapData {
  markers: MapMarker[];
  total_complaints: number;
  geolocated_count: number;
  missing_coordinates_count: number;
  blocks: CampusBlock[];
  blocks_table_available: boolean;
  locations: LocationItem[];
  block_issue_summary: Array<{
    label: string;
    total: number;
    open: number;
    critical: number;
    resolved: number;
  }>;
  center: { lat: number; lng: number } | null;
}

export interface AIFeedbackRow {
  id: string;
  complaint_id: string;
  user_id: string;
  original_prediction: OriginalPrediction;
  student_correction?: {
    edited_fields?: string[];
    changes?: Record<string, { original: unknown; corrected: unknown }>;
    final?: Record<string, unknown>;
  } | null;
  admin_correction?: {
    issue_type?: string;
    department_id?: string;
    department_name?: string;
    severity?: ComplaintSeverity;
    description?: string;
    notes?: string;
    verification_source?: string;
  } | null;
  feedback_rating?: 'correct' | 'partially_correct' | 'incorrect' | null;
  feedback_comment?: string | null;
  model_name?: string | null;
  inference_time_ms?: number | null;
  verification_status: 'pending' | 'verified' | 'rejected';
  verified_by?: string | null;
  verified_at?: string | null;
  created_at: string;
  student_name?: string | null;
  student_email?: string | null;
  verifier_name?: string | null;
  complaint?: {
    id: string;
    issue_type: string;
    description: string;
    severity: ComplaintSeverity;
    status: ComplaintStatus;
    department_id: string;
    department_name?: string;
    image_url?: string;
    created_at?: string;
  } | null;
}

export interface ResolutionFeedbackRow {
  id: string;
  complaint_id: string;
  rating: number;
  comment?: string | null;
  issue_resolved: boolean;
  created_at: string;
  student_name?: string | null;
  student_email?: string | null;
  complaint?: {
    id: string;
    issue_type: string;
    department_name?: string;
    severity: ComplaintSeverity;
    status: ComplaintStatus;
  } | null;
}

export interface AccuracyMetric {
  percentage: number | null;
  correct: number;
  total: number;
  status: 'sufficient' | 'low_sample' | 'insufficient_data';
  low_sample: boolean;
}

export interface AIAnalyticsData {
  generated_at: string;
  accuracy_basis: string;
  min_confident_sample_size: number;
  ai_feedback_counts: {
    total: number;
    pending: number;
    verified: number;
    rejected: number;
    with_student_corrections: number;
    with_admin_corrections: number;
  };
  classification_accuracy: AccuracyMetric;
  department_routing_accuracy: AccuracyMetric;
  severity_accuracy: AccuracyMetric;
  inference_time: {
    avg_ms: number | null;
    median_ms: number | null;
    min_ms: number | null;
    max_ms: number | null;
    sample_count: number;
    status: 'sufficient' | 'low_sample' | 'insufficient_data';
  };
  student_satisfaction: {
    avg_rating: number | null;
    response_count: number;
    issue_resolved_count: number;
    issue_resolved_pct: number | null;
    star_distribution: Record<string, number>;
    status: 'sufficient' | 'low_sample' | 'insufficient_data';
  };
  rating_distribution_verified: Record<string, number>;
  rating_distribution_all: Record<string, number>;
  department_accuracy: Array<{
    department: string;
    correct: number;
    total: number;
    accuracy_pct: number | null;
  }>;
  model_breakdown: Array<{
    model: string;
    count: number;
    avg_inference_ms: number | null;
  }>;
  inference_series: Array<{
    date: string;
    inference_time_ms: number;
    model_name: string;
    verification_status: string;
  }>;
}

export interface PortalUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  total_complaints: number;
  open_complaints: number;
  resolved_complaints: number;
  critical_complaints: number;
  last_complaint_at?: string | null;
}

export interface AlertItem {
  id: string;
  type: 'critical' | 'overdue' | 'pending_feedback';
  title: string;
  subtitle: string;
  complaint_id?: string;
  feedback_id?: string;
  severity: string;
  overdue_hours?: number;
  created_at: string;
}

export interface NotificationsData {
  generated_at: string;
  settings_persisted: boolean;
  counts: {
    total: number;
    critical: number;
    overdue: number;
    pending_feedback: number;
  };
  critical: AlertItem[];
  overdue: AlertItem[];
  pending_feedback: AlertItem[];
}

export interface AdminSettings {
  id: string;
  campus_name: string;
  sla_hours_critical: number;
  sla_hours_high: number;
  sla_hours_medium: number;
  sla_hours_low: number;
  notify_critical: boolean;
  notify_overdue: boolean;
  notify_pending_feedback: boolean;
  auto_escalate_overdue: boolean;
  campus_center_lat: number | null;
  campus_center_lng: number | null;
  updated_at?: string | null;
}
