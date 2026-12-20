
export type UserRole = 'student' | 'admin';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  authUserId?: string;
  rollNumber?: string;
  department?: string;
  hostelBlock?: string;
  roomNumber?: string;
  avatarUrl?: string;
  phone?: string;
}

export type ComplaintStatus =
  | 'submitted'
  | 'under_review'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'rejected';

export type ComplaintSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface AIAnalysis {
  category: string;
  issue: string;
  description: string;
  severity: ComplaintSeverity;
  confidence?: number;
  detected_objects?: string[];
  recommended_action?: string;
  estimated_resolution_time?: string;
}

export interface ComplaintHistoryItem {
  id: string;
  complaint_id: string;
  status?: ComplaintStatus;        // normalised by backend (new_status → status)
  old_status?: string;             // raw DB field
  new_status?: string;             // raw DB field
  comment?: string;
  updated_by: string;
  updated_by_role?: 'admin' | 'system';
  created_at: string;
}

export interface Complaint {
  id: string;
  user_id: string;
  userName?: string;
  userEmail?: string;
  department_id: string;
  department_name: string;
  location_id?: string;
  location_name?: string;
  latitude?: number;
  longitude?: number;
  image_url: string;
  issue_type: string;
  description: string;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  ai_analysis?: AIAnalysis;
  created_at: string;
  updated_at: string;
  history?: ComplaintHistoryItem[];
}

export interface Department {
  id: string;
  name: string;
  code: string;
  iconName: string;
  activeTicketsCount: number;
}

// ---------------------------------------------------------------------------
// Lost & Found Module Types
// ---------------------------------------------------------------------------

export type LostFoundItemType = 'lost' | 'found';

export type LostFoundItemStatus =
  | 'open'
  | 'claimed'
  | 'recovered'
  | 'returned'
  | 'closed'
  | 'flagged'
  | 'duplicate';

export interface LostFoundExtractedData {
  item_type?: LostFoundItemType | '';
  item_name?: string;
  category?: string;
  color?: string;
  brand?: string;
  location?: string;
  item_date?: string;
  distinctive_features?: string;
  contact_number?: string;
  description?: string;
  image_path?: string;
  image_url?: string;
  missing_fields?: string[];
  ready_to_submit?: boolean;
  has_image?: boolean;
  visual_analysis?: {
    item_name?: string;
    category?: string;
    color?: string;
    brand?: string;
    distinctive_features?: string;
    description?: string;
    confidence?: number;
  };
}

export interface LostFoundItem {
  id: string;
  user_id: string;
  item_type: LostFoundItemType;
  item_name: string;
  category: string;
  color?: string | null;
  brand?: string | null;
  description?: string | null;
  distinctive_features?: string | null;
  location: string;
  approximate_location?: string;
  latitude?: number | null;
  longitude?: number | null;
  item_date?: string;
  image_url?: string | null;
  image_path?: string | null;
  status: LostFoundItemStatus;
  display_status?: string;
  contact_number?: string | null;
  additional_details?: Record<string, any> | null;
  reporter_name?: string;
  reporter_email?: string;
  match_count?: number;
  claim_count?: number;
  created_at: string;
  updated_at: string;
}

export interface LostFoundChat {
  id: string;
  user_id: string;
  intent: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface LostFoundMessage {
  id: string;
  chat_id: string;
  sender: 'user' | 'assistant' | 'system';
  message: string;
  image_url?: string | null;
  image_path?: string | null;
  extracted_data?: LostFoundExtractedData | null;
  created_at: string;
}

export interface LostFoundMatch {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  match_score: number;
  match_percentage: number;
  is_high_match?: boolean;
  match_reason: string;
  status: string;
  is_confirmed: boolean;
  admin_approved?: boolean;
  approval_note?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  disclaimer: string;
  created_at: string;
  lost_item?: LostFoundItem | null;
  found_item?: LostFoundItem | null;
}

export interface LostFoundClaim {
  id: string;
  item_id: string;
  claimant_id: string;
  claim_description: string;
  status: 'pending' | 'approved' | 'rejected' | 'resolved' | 'withdrawn';
  claimant_name?: string;
  claimant_email?: string | null;
  claimant_contact?: string | null;
  owner_contact?: string | null;
  item?: LostFoundItem | null;
  created_at: string;
  updated_at: string;
}

export interface LostFoundNotification {
  match_id: string;
  notification_role?: 'lost_owner' | 'found_reporter';
  is_high_match?: boolean;
  lost_item_id: string;
  lost_item_name: string;
  found_item_id: string;
  found_item_name: string;
  match_percentage: number;
  created_at: string;
}

export interface LostFoundAdminSummary {
  total_items: number;
  open_lost: number;
  open_found: number;
  flagged_or_duplicate: number;
  resolved_items: number;
  pending_claims: number;
  pending_matches?: number;
  approved_matches?: number;
}

// ---------------------------------------------------------------------------
// Human-in-the-Loop (HITL) Feedback System Types
// ---------------------------------------------------------------------------

export type AIFeedbackRating = 'correct' | 'partially_correct' | 'incorrect';

export type VerificationStatus = 'pending' | 'verified' | 'rejected';

export interface OriginalAIPrediction {
  issue?: string;
  category?: string;
  department_id?: string | null;
  department_name?: string;
  severity?: ComplaintSeverity | string;
  description?: string;
  confidence?: number | string | null;
  agent_decisions?: Record<string, any> | null;
}

export interface PredictionFieldDiff {
  original: any;
  corrected: any;
  original_id?: string | null;
  corrected_id?: string | null;
}

export interface StudentCorrectionDiff {
  edited_fields: string[];
  changes: Record<string, PredictionFieldDiff>;
  final: {
    issue_type?: string;
    department_id?: string | null;
    department_name?: string;
    severity?: string;
    description?: string;
  };
}

export interface AdminCorrection {
  issue_type?: string;
  department_id?: string;
  department_name?: string;
  severity?: ComplaintSeverity;
  description?: string;
  notes?: string;
}

export interface AIFeedback {
  id: string;
  complaint_id: string;
  user_id: string;
  original_prediction: OriginalAIPrediction;
  student_correction?: StudentCorrectionDiff | null;
  admin_correction?: AdminCorrection | null;
  feedback_rating?: AIFeedbackRating | null;
  feedback_comment?: string | null;
  model_name?: string | null;
  inference_time_ms?: number | null;
  verification_status: VerificationStatus;
  verified_by?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
  // Hydrated fields (admin listings)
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

export interface ResolutionFeedback {
  id: string;
  complaint_id: string;
  user_id: string;
  rating: number;
  comment?: string | null;
  issue_resolved: boolean;
  created_at: string;
  updated_at: string;
  // Hydrated fields (admin listings)
  student_name?: string | null;
  student_email?: string | null;
  complaint?: {
    id: string;
    issue_type: string;
    department_id: string;
    department_name?: string;
    severity: ComplaintSeverity;
    status: ComplaintStatus;
  } | null;
}

export interface LostFoundFeedback {
  id: string;
  match_id: string;
  user_id: string;
  is_correct_match: boolean;
  feedback_comment?: string | null;
  original_match_score?: number | null;
  verification_status: VerificationStatus;
  verified_by?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
  // Hydrated fields (admin listings)
  student_name?: string | null;
  student_email?: string | null;
  verifier_name?: string | null;
  match?: {
    id: string;
    match_score?: number | null;
    match_reason?: string | null;
    status?: string | null;
    lost_item?: Partial<LostFoundItem> | null;
    found_item?: Partial<LostFoundItem> | null;
  } | null;
}

export interface AccuracyMetric {
  percentage: number | null;
  correct: number;
  total: number;
  status: 'sufficient' | 'low_sample' | 'insufficient_data';
  low_sample: boolean;
}

export interface FeedbackAnalytics {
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
  lost_found_feedback_counts: {
    total: number;
    pending: number;
    verified: number;
    rejected: number;
  };
  classification_accuracy: AccuracyMetric;
  department_routing_accuracy: AccuracyMetric;
  severity_accuracy: AccuracyMetric;
  match_precision: AccuracyMetric;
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
  rating_distribution_verified: {
    correct: number;
    partially_correct: number;
    incorrect: number;
    unrated: number;
  };
  rating_distribution_all: {
    correct: number;
    partially_correct: number;
    incorrect: number;
    unrated: number;
  };
  department_accuracy: Array<{
    department: string;
    correct: number;
    total: number;
    accuracy_pct: number | null;
  }>;
  match_score_breakdown: Array<{
    label: string;
    correct: number;
    total: number;
    precision_pct: number | null;
  }>;
}
