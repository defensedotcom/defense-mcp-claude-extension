export interface DetectionData {
  id: string;
  created_at: string;
  updated_at: string;
  assets_count: number;
  users_count: number;
  threat_id?: string;
  threat_title?: string;
  threat_risk_score?: string;
}

export interface ThreatData {
  id: string;
  risk_score: string;
  title: string;
  description: string;
  assets_count: number;
  aasm_state: string;
  created_at: string;
  [key: string]: unknown;
}

export interface ThreatsResponse {
  threats: Record<string, unknown>[];
}

export interface TrainingQuestion {
  question: string;
  question_type: string;
  difficulty: string;
  context?: string;
  hints: string[];
}

export interface TrainingModule {
  title: string;
  description: string;
  questions: TrainingQuestion[];
  threat_context?: Record<string, unknown> | null;
}

export interface TrainingSession {
  session_id: string;
  user_id?: string;
  current_question: number;
  questions: TrainingQuestion[];
  responses: Record<string, unknown>[];
  score: number;
  started_at: string;
  completed: boolean;
}

export interface ApiResponse {
  results?: Record<string, unknown>[];
  page?: number;
  per_page?: number;
  total_pages?: number;
  total_count?: number;
  [key: string]: unknown;
}
