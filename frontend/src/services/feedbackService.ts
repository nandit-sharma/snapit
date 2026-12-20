import { api } from './api';
import {
  AdminCorrection,
  AIFeedback,
  AIFeedbackRating,
  FeedbackAnalytics,
  LostFoundFeedback,
  ResolutionFeedback,
} from '../types';

export const feedbackService = {
  // ---- Student / Authenticated Feedback APIs ----

  async submitAIFeedback(params: {
    complaint_id: string;
    feedback_rating: AIFeedbackRating;
    feedback_comment?: string | null;
  }): Promise<AIFeedback> {
    const res = await api.post<{ message: string; feedback: AIFeedback }>('/feedback/ai', {
      complaint_id: params.complaint_id,
      feedback_rating: params.feedback_rating,
      feedback_comment: params.feedback_comment || null,
    });
    return res.feedback;
  },

  async getAIFeedbackByComplaint(complaintId: string): Promise<AIFeedback | null> {
    const res = await api.get<{ feedback: AIFeedback | null }>(
      `/feedback/ai/complaint/${encodeURIComponent(complaintId)}`
    );
    return res.feedback || null;
  },

  async submitResolutionFeedback(params: {
    complaint_id: string;
    rating: number;
    issue_resolved: boolean;
    comment?: string | null;
  }): Promise<ResolutionFeedback> {
    const res = await api.post<{ message: string; feedback: ResolutionFeedback }>(
      '/feedback/resolution',
      {
        complaint_id: params.complaint_id,
        rating: params.rating,
        issue_resolved: params.issue_resolved,
        comment: params.comment || null,
      }
    );
    return res.feedback;
  },

  async getResolutionFeedbackByComplaint(
    complaintId: string
  ): Promise<ResolutionFeedback | null> {
    const res = await api.get<{ feedback: ResolutionFeedback | null }>(
      `/feedback/resolution/complaint/${encodeURIComponent(complaintId)}`
    );
    return res.feedback || null;
  },

  async submitLostFoundFeedback(params: {
    match_id: string;
    is_correct_match: boolean;
    feedback_comment?: string | null;
  }): Promise<LostFoundFeedback> {
    const res = await api.post<{ message: string; feedback: LostFoundFeedback }>(
      '/feedback/lost-found',
      {
        match_id: params.match_id,
        is_correct_match: params.is_correct_match,
        feedback_comment: params.feedback_comment || null,
      }
    );
    return res.feedback;
  },

  async getMyLostFoundFeedback(): Promise<LostFoundFeedback[]> {
    const res = await api.get<{ feedback: LostFoundFeedback[] }>('/feedback/lost-found/mine');
    return res.feedback || [];
  },

  // ---- Admin Feedback Review & Analytics APIs ----

  async adminListAIFeedback(params?: {
    verification_status?: string;
    rating?: string;
  }): Promise<AIFeedback[]> {
    const qs = new URLSearchParams();
    if (params?.verification_status) {
      qs.set('verification_status', params.verification_status);
    }
    if (params?.rating) {
      qs.set('rating', params.rating);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await api.get<{ feedback: AIFeedback[] }>(`/admin/feedback/ai${suffix}`);
    return res.feedback || [];
  },

  async adminVerifyAIFeedback(
    feedbackId: string,
    payload: {
      decision: 'verified' | 'rejected';
      admin_correction?: AdminCorrection | null;
      apply_to_complaint?: boolean;
    }
  ): Promise<AIFeedback> {
    const res = await api.patch<{ message: string; feedback: AIFeedback }>(
      `/admin/feedback/ai/${encodeURIComponent(feedbackId)}/verify`,
      payload
    );
    return res.feedback;
  },

  async adminListLostFoundFeedback(verificationStatus = 'all'): Promise<LostFoundFeedback[]> {
    const res = await api.get<{ feedback: LostFoundFeedback[] }>(
      `/admin/feedback/lost-found?verification_status=${encodeURIComponent(verificationStatus)}`
    );
    return res.feedback || [];
  },

  async adminVerifyLostFoundFeedback(
    feedbackId: string,
    decision: 'verified' | 'rejected'
  ): Promise<LostFoundFeedback> {
    const res = await api.patch<{ message: string; feedback: LostFoundFeedback }>(
      `/admin/feedback/lost-found/${encodeURIComponent(feedbackId)}/verify`,
      { decision }
    );
    return res.feedback;
  },

  async adminListResolutionFeedback(): Promise<ResolutionFeedback[]> {
    const res = await api.get<{ feedback: ResolutionFeedback[] }>('/admin/feedback/resolution');
    return res.feedback || [];
  },

  async adminGetAnalytics(): Promise<FeedbackAnalytics> {
    return api.get<FeedbackAnalytics>('/admin/feedback/analytics');
  },
};
