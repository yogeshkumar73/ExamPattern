/**
 * Shared TypeScript Interfaces for the AI Interviewer Workspace:
 * PDF Document Context, Question Recheck & Verification, Answer Fact-Checking,
 * and Live Cross-Questioning across Text, Chat, and Voice modes.
 */

export type InterviewDifficulty = "Easy" | "Medium" | "Hard";

export type QuestionVerificationStatus =
  | "verified"
  | "needs_revision"
  | "unverified";

export type AnswerVerificationVerdict =
  | "verified"
  | "partial"
  | "needs_correction";

export interface InterviewPdfContext {
  fileName: string;
  extractedText: string;
  charCount: number;
  detectedTopics: string[];
  loadedAt: string;
}

export interface VerifiedInterviewQuestion {
  _id: string;
  prompt: string;
  category: string;
  difficulty: InterviewDifficulty;
  source?: "bank" | "pdf" | "ai";
  verificationStatus: QuestionVerificationStatus;
  verificationScore: number;
  expectedKeyPoints: string[];
  crossQuestion: string;
  recheckNotes?: string;
}

export interface AnswerVerificationResult {
  verdict: AnswerVerificationVerdict;
  score: number;
  matchedKeyPoints: string[];
  missingKeyPoints: string[];
  factCheckSummary: string;
  crossQuestion: string;
  improvedAnswerHint: string;
  engine: string;
}
