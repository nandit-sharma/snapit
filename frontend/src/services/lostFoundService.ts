import { api, apiRequest } from './api';
import {
  LostFoundAdminSummary,
  LostFoundChat,
  LostFoundClaim,
  LostFoundExtractedData,
  LostFoundItem,
  LostFoundItemType,
  LostFoundMatch,
  LostFoundMessage,
  LostFoundNotification,
} from '../types';

function buildImagePart(imageUri: string, defaultName = 'item.jpg') {
  const filename = imageUri.split('/').pop() || defaultName;
  const ext = filename.split('.').pop()?.toLowerCase();
  const mimeType =
    ext === 'png'
      ? 'image/png'
      : ext === 'webp'
      ? 'image/webp'
      : 'image/jpeg';
  return {
    uri: imageUri,
    name: filename,
    type: mimeType,
  } as any;
}

export interface AnalyzeLostFoundImageResponse {
  message: string;
  image_path: string;
  image_url: string;
  extraction: {
    item_name: string;
    category: string;
    color: string;
    brand: string;
    distinctive_features: string;
    description: string;
    confidence: number;
  };
}

export interface ChatTurnResponse {
  chat_id: string;
  intent: string;
  user_message: LostFoundMessage;
  assistant_message: LostFoundMessage;
  extracted_data: LostFoundExtractedData;
  missing_fields: string[];
  ready_to_submit: boolean;
  vision_analysis?: Record<string, any> | null;
}

export interface CreateItemPayload {
  item_type: LostFoundItemType;
  item_name: string;
  category: string;
  color?: string;
  brand?: string;
  description?: string;
  distinctive_features?: string;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  item_date?: string;
  contact_number?: string;
  image_path?: string | null;
  image_url?: string | null;
  chat_id?: string | null;
  allow_without_image?: boolean;
  additional_details?: Record<string, any>;
}

export interface CreateItemResponse {
  message: string;
  item: LostFoundItem;
  potential_matches: LostFoundMatch[];
  possible_duplicates: Array<{
    item_id: string;
    item_name: string;
    location: string;
    similarity_percentage: number;
    reason: string;
  }>;
  notified_lost_matches: Array<{
    match_id: string;
    lost_item_id: string;
    lost_item_name: string;
    match_percentage: number;
    is_high_match?: boolean;
    match_reason: string;
  }>;
}

export const lostFoundService = {
  async getCategories(): Promise<string[]> {
    const res = await api.get<{ categories: string[] }>('/lost-found/categories', false);
    return res.categories || [];
  },

  async analyzeImage(
    imageUri: string,
    hintType?: LostFoundItemType
  ): Promise<AnalyzeLostFoundImageResponse> {
    const formData = new FormData();
    formData.append('file', buildImagePart(imageUri, 'lost-found.jpg'));
    if (hintType) {
      formData.append('hint_type', hintType);
    }
    return apiRequest<AnalyzeLostFoundImageResponse>('/lost-found/analyze-image', {
      method: 'POST',
      body: formData,
    });
  },

  async listChats(): Promise<LostFoundChat[]> {
    const res = await api.get<{ chats: LostFoundChat[] }>('/lost-found/chats');
    return res.chats || [];
  },

  async createChat(intent = 'unknown'): Promise<LostFoundChat> {
    const res = await api.post<{ chat: LostFoundChat }>('/lost-found/chats', { intent });
    return res.chat;
  },

  async getChat(chatId: string): Promise<{
    chat: LostFoundChat;
    messages: LostFoundMessage[];
    extracted_data: LostFoundExtractedData;
  }> {
    return api.get(`/lost-found/chats/${encodeURIComponent(chatId)}`);
  },

  async sendChatMessage(params: {
    chatId?: string | null;
    message: string;
    imageUri?: string | null;
    existingImagePath?: string | null;
  }): Promise<ChatTurnResponse> {
    const formData = new FormData();
    formData.append('message', params.message || '');
    if (params.chatId) {
      formData.append('chat_id', params.chatId);
    }
    if (params.existingImagePath) {
      formData.append('existing_image_path', params.existingImagePath);
    }
    if (params.imageUri) {
      formData.append('file', buildImagePart(params.imageUri, 'chat-item.jpg'));
    }

    return apiRequest<ChatTurnResponse>('/lost-found/chat/message', {
      method: 'POST',
      body: formData,
    });
  },

  async createItem(payload: CreateItemPayload): Promise<CreateItemResponse> {
    return api.post<CreateItemResponse>('/lost-found/items', payload);
  },

  async browseFoundItems(params?: {
    search?: string;
    category?: string;
    color?: string;
  }): Promise<LostFoundItem[]> {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.color?.trim()) qs.set('color', params.color.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await api.get<{ items: LostFoundItem[] }>(`/lost-found/items/found${suffix}`);
    return res.items || [];
  },

  async getMyItems(): Promise<{
    items: LostFoundItem[];
    lost_items: LostFoundItem[];
    found_items: LostFoundItem[];
  }> {
    return api.get('/lost-found/items/mine');
  },

  async getItemDetail(itemId: string): Promise<{
    item: LostFoundItem;
    matches: LostFoundMatch[];
    claims: LostFoundClaim[];
    is_owner: boolean;
  }> {
    return api.get(`/lost-found/items/${encodeURIComponent(itemId)}`);
  },

  async getMyMatches(): Promise<{
    potential_matches: LostFoundMatch[];
    notifications: LostFoundNotification[];
    my_claims: LostFoundClaim[];
    incoming_claims: LostFoundClaim[];
  }> {
    return api.get('/lost-found/matches');
  },

  async rerunMatch(itemId: string): Promise<LostFoundMatch[]> {
    const res = await api.post<{ matches: LostFoundMatch[] }>(
      `/lost-found/items/${encodeURIComponent(itemId)}/match`,
      {}
    );
    return res.matches || [];
  },

  async submitClaim(
    itemId: string,
    claimDescription: string,
    contactNumber?: string,
    matchId?: string
  ): Promise<{ message: string; claim: LostFoundClaim }> {
    return api.post(`/lost-found/items/${encodeURIComponent(itemId)}/claims`, {
      claim_description: claimDescription,
      contact_number: contactNumber || null,
      match_id: matchId || null,
    });
  },

  async resolveItem(
    itemId: string,
    status: 'recovered' | 'returned' | 'closed'
  ): Promise<{ message: string; item: LostFoundItem }> {
    return api.patch(`/lost-found/items/${encodeURIComponent(itemId)}/status`, { status });
  },

  async dismissMatch(matchId: string): Promise<void> {
    await api.patch(`/lost-found/matches/${encodeURIComponent(matchId)}/dismiss`, {});
  },

  // Admin Lost & Found APIs
  async adminGetSummary(): Promise<LostFoundAdminSummary> {
    return api.get('/admin/lost-found/summary');
  },

  async adminListItems(params?: {
    status?: string;
    item_type?: string;
    flagged_only?: boolean;
  }): Promise<LostFoundItem[]> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.item_type) qs.set('item_type', params.item_type);
    if (params?.flagged_only) qs.set('flagged_only', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await api.get<{ items: LostFoundItem[] }>(`/admin/lost-found/items${suffix}`);
    return res.items || [];
  },

  async adminReviewItem(
    itemId: string,
    action: 'approve' | 'flag_fraud' | 'mark_duplicate' | 'close' | 'mark_returned',
    note?: string
  ): Promise<{ message: string; item: LostFoundItem }> {
    return api.patch(`/admin/lost-found/items/${encodeURIComponent(itemId)}/review`, {
      action,
      note: note || null,
    });
  },

  async adminListClaims(status = 'all'): Promise<LostFoundClaim[]> {
    const res = await api.get<{ claims: LostFoundClaim[] }>(
      `/admin/lost-found/claims?status=${encodeURIComponent(status)}`
    );
    return res.claims || [];
  },

  async adminVerifyClaim(
    claimId: string,
    decision: 'approve' | 'reject',
    note?: string
  ): Promise<{ message: string; claim: LostFoundClaim }> {
    return api.patch(`/admin/lost-found/claims/${encodeURIComponent(claimId)}/verify`, {
      decision,
      note: note || null,
    });
  },

  async adminListMatches(status = 'all'): Promise<LostFoundMatch[]> {
    const res = await api.get<{ matches: LostFoundMatch[] }>(
      `/admin/lost-found/matches?status=${encodeURIComponent(status)}`
    );
    return res.matches || [];
  },

  async adminReviewMatch(
    matchId: string,
    decision: 'approve' | 'reject',
    note?: string
  ): Promise<{ message: string; match: LostFoundMatch }> {
    return api.patch(`/admin/lost-found/matches/${encodeURIComponent(matchId)}/review`, {
      decision,
      note: note || null,
    });
  },
};
