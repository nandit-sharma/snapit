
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
}
