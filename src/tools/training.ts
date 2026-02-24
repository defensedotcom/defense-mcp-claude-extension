import * as crypto from "node:crypto";
import { getDefenseClient } from "../client.js";
import { categorizeThreat } from "../utils.js";
import {
  TRAINING_TEMPLATES,
  type TemplateQuestion,
} from "../training-templates.js";
import type { TrainingSession, TrainingQuestion } from "../types.js";
import { getBiggestRisks, getNewThreats } from "./threats.js";

// Training session storage: Map<customerHash, Map<sessionId, TrainingSession>>
const trainingSessions = new Map<string, Map<string, TrainingSession>>();

function getCustomerKey(): string {
  const apiToken = process.env.DEFENSE_API_TOKEN;
  if (!apiToken) {
    throw new Error("No API token - customer cannot be identified");
  }
  return crypto.createHash("sha256").update(apiToken).digest("hex");
}

export async function generateTrainingQuestions(
  threatId?: string,
  threatType?: string,
  difficulty: string = "intermediate",
  count: number = 3
): Promise<Record<string, unknown>> {
  if (count < 1 || count > 10) {
    return {
      error: "Question count must be between 1 and 10",
      questions: [],
    };
  }

  try {
    const client = getDefenseClient();
    let trainingContext: Record<string, unknown> | null = null;
    let questionPool: TemplateQuestion[] = [];

    if (threatId) {
      const threats = await client.getThreats(undefined, true);
      const threat = (
        (threats.results ?? []) as Record<string, unknown>[]
      ).find((t) => t.id === threatId);

      if (threat) {
        trainingContext = threat;
        const threatContent =
          `${(threat.title as string) ?? ""} ${(threat.description as string) ?? ""}`.toLowerCase();
        const threatCategory = categorizeThreat(threatContent);
        if (threatCategory in TRAINING_TEMPLATES) {
          questionPool.push(
            ...TRAINING_TEMPLATES[threatCategory].questions
          );
        }
      }
    } else if (
      threatType &&
      threatType.toLowerCase() in TRAINING_TEMPLATES
    ) {
      questionPool.push(
        ...TRAINING_TEMPLATES[threatType.toLowerCase()].questions
      );
    }

    // Default to all questions if no specific context
    if (questionPool.length === 0) {
      for (const category of Object.values(TRAINING_TEMPLATES)) {
        questionPool.push(...category.questions);
      }
    }

    // Filter by difficulty
    if (difficulty !== "all") {
      questionPool = questionPool.filter(
        (q) => q.difficulty === difficulty
      );
    }

    // Randomly select questions
    const selectedQuestions = sampleArray(
      questionPool,
      Math.min(count, questionPool.length)
    );

    return {
      title: `Security Training - ${threatType ? capitalize(threatType) : "General"}`,
      description: `Training questions based on ${threatId ? "current threat" : threatType ?? "general security concepts"}`,
      questions: selectedQuestions.map((q) => ({
        question: q.question,
        question_type: q.question_type,
        difficulty: q.difficulty,
        hints: q.hints,
      })),
      threat_context: trainingContext,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      error: `Failed to generate training questions: ${msg}`,
      questions: [],
    };
  }
}

export async function getTrainingForThreat(
  threatId: string
): Promise<Record<string, unknown>> {
  try {
    const client = getDefenseClient();
    const threat = await client.getThreatById(threatId);

    if (!threat) {
      return {
        error: `Threat with ID ${threatId} not found. The threat may not exist or may not be accessible through the current API permissions.`,
        training: null,
        debug_info: { searched_threat_id: threatId },
      };
    }

    const threatContent = `${(threat.title as string) ?? ""} ${(threat.description as string) ?? ""}`;
    const trainingType = categorizeThreat(threatContent);

    const trainingResult = await generateTrainingQuestions(
      threatId,
      trainingType,
      "intermediate",
      5
    );

    return {
      threat_details: {
        id: threat.id,
        title: threat.title,
        risk_score: threat.risk_score,
        description: threat.description,
        aasm_state: threat.aasm_state,
        assets_count: (threat.assets_count as number) ?? 0,
        created_at: threat.created_at,
      },
      training_type: trainingType,
      training_module: trainingResult,
      remediation_status:
        threat.aasm_state === "remediated"
          ? "This threat has been remediated"
          : "This threat is currently active",
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get training for threat: ${msg}` };
  }
}

export async function getSecurityAwarenessBrief(): Promise<
  Record<string, unknown>
> {
  try {
    const recentThreats = await getNewThreats(7);
    const topRisks = await getBiggestRisks();

    const allThreats = [
      ...((recentThreats.threats ?? []) as Record<string, unknown>[]),
      ...((topRisks.threats ?? []) as Record<string, unknown>[]),
    ];

    // Deduplicate
    const seen = new Map<string, Record<string, unknown>>();
    for (const threat of allThreats) {
      const id = threat.id as string;
      if (id && !seen.has(id)) seen.set(id, threat);
    }
    const uniqueThreats = Array.from(seen.values());

    const threatTypes: Record<string, number> = {};
    for (const threat of uniqueThreats) {
      const content = `${(threat.title as string) ?? ""} ${(threat.description as string) ?? ""}`;
      const category = categorizeThreat(content);
      threatTypes[category] = (threatTypes[category] ?? 0) + 1;
    }

    // Find top threat type
    let topThreatType = "general";
    let maxCount = 0;
    for (const [type, count] of Object.entries(threatTypes)) {
      if (count > maxCount) {
        maxCount = count;
        topThreatType = type;
      }
    }

    const recommendedTraining = await generateTrainingQuestions(
      undefined,
      topThreatType,
      "intermediate",
      3
    );

    return {
      period: "Last 7 days",
      threat_summary: {
        total_threats: uniqueThreats.length,
        threat_breakdown: threatTypes,
        primary_concern: topThreatType,
      },
      recommended_training: recommendedTraining,
      key_reminders: [
        "Always verify sender identity before clicking links or downloading attachments",
        "Keep systems and software updated with latest security patches",
        "Report suspicious activity immediately to the security team",
        "Use strong, unique passwords with multi-factor authentication",
        "Regular backups are your best defense against ransomware",
      ],
      emergency_contacts: {
        security_team: "security@defense.com",
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      error: `Failed to generate security awareness brief: ${msg}`,
    };
  }
}

export async function startTrainingSession(
  threatId?: string,
  difficulty: string = "intermediate",
  sessionType: string = "general"
): Promise<Record<string, unknown>> {
  const customerKey = getCustomerKey();
  const sessionId = crypto.randomUUID().slice(0, 8);

  const trainingData = await generateTrainingQuestions(
    threatId,
    sessionType,
    difficulty,
    5
  );

  if (trainingData.error) return trainingData;

  const questions = (trainingData.questions ?? []) as TrainingQuestion[];

  const session: TrainingSession = {
    session_id: sessionId,
    current_question: 0,
    questions,
    responses: [],
    score: 0,
    started_at: new Date().toISOString(),
    completed: false,
  };

  if (!trainingSessions.has(customerKey)) {
    trainingSessions.set(customerKey, new Map());
  }
  trainingSessions.get(customerKey)!.set(sessionId, session);

  if (questions.length > 0) {
    return {
      session_id: sessionId,
      total_questions: questions.length,
      current_question: 1,
      question: questions[0],
      progress: `1/${questions.length}`,
      instructions: [
        "Answer each question to the best of your ability",
        "You can ask for hints if needed",
        "Type your answer when ready to proceed",
      ],
    };
  }

  return { error: "No questions available for this training session" };
}

export async function getTrainingHint(
  sessionId: string
): Promise<Record<string, unknown>> {
  const customerKey = getCustomerKey();

  const customerSessions = trainingSessions.get(customerKey);
  if (!customerSessions || !customerSessions.has(sessionId)) {
    return { error: "Training session not found" };
  }

  const session = customerSessions.get(sessionId)!;

  if (session.completed) {
    return { error: "Training session already completed" };
  }

  if (session.current_question >= session.questions.length) {
    return { error: "No current question" };
  }

  const currentQ = session.questions[session.current_question];

  if (!currentQ.hints || currentQ.hints.length === 0) {
    return { message: "No hints available for this question" };
  }

  const hint =
    currentQ.hints[Math.floor(Math.random() * currentQ.hints.length)];

  return {
    hint,
    question: currentQ.question,
    remaining_hints: currentQ.hints.length - 1,
  };
}

export async function submitTrainingAnswer(
  sessionId: string,
  answer: string,
  requestNext: boolean = true
): Promise<Record<string, unknown>> {
  const customerKey = getCustomerKey();

  const customerSessions = trainingSessions.get(customerKey);
  if (!customerSessions || !customerSessions.has(sessionId)) {
    return { error: "Training session not found" };
  }

  const session = customerSessions.get(sessionId)!;

  if (session.completed) {
    return { error: "Training session already completed" };
  }

  if (session.current_question >= session.questions.length) {
    return { error: "No more questions in this session" };
  }

  const currentQ = session.questions[session.current_question];

  session.responses.push({
    question: currentQ.question,
    user_answer: answer,
    timestamp: new Date().toISOString(),
    question_type: currentQ.question_type,
    difficulty: currentQ.difficulty,
  });

  session.current_question++;

  // Check if session is complete
  if (session.current_question >= session.questions.length) {
    session.completed = true;

    const questionTypes = [
      ...new Set(
        session.responses.map((r) => r.question_type as string)
      ),
    ];
    const difficultyLevels = [
      ...new Set(session.responses.map((r) => r.difficulty as string)),
    ];

    return {
      session_completed: true,
      total_questions: session.questions.length,
      responses_recorded: session.responses.length,
      session_summary: {
        started_at: session.started_at,
        completed_at: new Date().toISOString(),
        question_types_covered: questionTypes,
        difficulty_levels: difficultyLevels,
      },
      message:
        "Great job completing the training session! Your responses have been recorded for review.",
    };
  }

  if (requestNext) {
    const nextQuestion = session.questions[session.current_question];
    return {
      answer_recorded: true,
      current_question: session.current_question + 1,
      total_questions: session.questions.length,
      question: nextQuestion,
      progress: `${session.current_question + 1}/${session.questions.length}`,
    };
  }

  return {
    answer_recorded: true,
    message: "Answer recorded. Ask for the next question when ready.",
  };
}

export async function getTrainingSessionStatus(
  sessionId: string
): Promise<Record<string, unknown>> {
  const customerKey = getCustomerKey();

  const customerSessions = trainingSessions.get(customerKey);
  if (!customerSessions || !customerSessions.has(sessionId)) {
    return { error: "Training session not found" };
  }

  const session = customerSessions.get(sessionId)!;

  const progressPercentage = session.questions.length > 0
    ? Math.round(
        (session.responses.length / session.questions.length) * 1000
      ) / 10
    : 0;

  return {
    session_id: sessionId,
    completed: session.completed,
    current_question: session.completed
      ? "Complete"
      : session.current_question + 1,
    total_questions: session.questions.length,
    questions_answered: session.responses.length,
    started_at: session.started_at,
    progress_percentage: progressPercentage,
  };
}

// Helpers

function sampleArray<T>(arr: T[], n: number): T[] {
  const shuffled = [...arr];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, n);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
