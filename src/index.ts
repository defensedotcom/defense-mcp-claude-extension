import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import {
  getBiggestRisks,
  getThreatToRemediateFirst,
  getNewThreats,
  getLatestDetections,
  getThreatsByAssignee,
  getThreatsBySource,
  searchThreatsByKeyword,
  getThreatDetailsWithContext,
} from "./tools/threats.js";

import { getWorkloadAnalysis } from "./tools/workload.js";

import {
  generateTrainingQuestions,
  getTrainingForThreat,
  getSecurityAwarenessBrief,
  startTrainingSession,
  submitTrainingAnswer,
  getTrainingHint,
  getTrainingSessionStatus,
} from "./tools/training.js";

const server = new McpServer({
  name: "Defense MCP",
  version: "1.0.0",
});

// --- Threat tools ---

server.tool(
  "get_biggest_risks",
  "Get the biggest security risks based on risk score and other factors",
  {},
  async () => {
    const result = await getBiggestRisks();
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_threat_to_remediate_first",
  "Determine which threat should be remediated first",
  {
    days: z.number().min(1).max(365).default(1).describe("Number of days to look back (1-365). Note: Not currently used, included for API consistency."),
  },
  async ({ days }) => {
    const result = await getThreatToRemediateFirst(days);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_new_threats",
  "Get new security threats from the last N days",
  { days: z.number().min(1).max(365).default(1).describe("Number of days to look back (1-365)") },
  async ({ days }) => {
    const result = await getNewThreats(days);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_latest_detections",
  "Get the latest detection events from the last N days, optionally filtered by threat ID",
  {
    days: z.number().min(1).max(365).default(1).describe("Number of days to look back (1-365)"),
    threat_id: z.string().optional().describe("Specific threat ID to filter detections for"),
  },
  async ({ days, threat_id }) => {
    const result = await getLatestDetections(days, threat_id);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_threats_by_assignee",
  "Get all threats assigned to a specific person",
  {
    assignee_email: z.string().describe("Email address of the assignee"),
  },
  async ({ assignee_email }) => {
    const result = await getThreatsByAssignee(assignee_email);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_threats_by_source",
  "Get threats filtered by source type from the last N days. Supports aliases (e.g., 'pentest', 'm365', 'vuln scan')",
  {
    source_type: z.string().describe("Source type to filter by (supports aliases like 'pentest', 'm365', 'vuln scan')"),
    days: z.number().min(1).max(365).default(7).describe("Number of days to look back (1-365, default: 7)"),
    state: z.string().nullable().default("detected").describe("Threat state filter - 'detected' (open), 'remediated' (closed), null for all (default: 'detected')"),
  },
  async ({ source_type, days, state }) => {
    const result = await getThreatsBySource(source_type, days, state);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "search_threats_by_keyword",
  "Search for threats containing specific keywords in title or description",
  {
    keyword: z.string().describe("Search keyword"),
    include_description: z.boolean().default(true).describe("Whether to search in description too"),
  },
  async ({ keyword, include_description }) => {
    const result = await searchThreatsByKeyword(keyword, include_description);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_threat_details_with_context",
  "Get comprehensive threat details including assets, users, and detections",
  {
    threat_id: z.string().describe("Threat ID to get details for"),
  },
  async ({ threat_id }) => {
    const result = await getThreatDetailsWithContext(threat_id);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

// --- Workload tool ---

server.tool(
  "get_workload_analysis",
  "Analyze current threat workload and assignments with dashboard-like overview",
  {
    days: z.number().min(1).max(365).optional().describe("Days to analyze (1-365, omit for all time)"),
  },
  async ({ days }) => {
    const result = await getWorkloadAnalysis(days);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

// --- Training tools ---

server.tool(
  "generate_training_questions",
  "Generate training questions based on current threats or specific threat types",
  {
    threat_id: z.string().optional().describe("Specific threat ID to base questions on"),
    threat_type: z.string().optional().describe("Threat category (ransomware, malware, phishing, vulnerability_management, network_security, general)"),
    difficulty: z.enum(["beginner", "intermediate", "advanced", "all"]).default("intermediate").describe("Difficulty level"),
    count: z.number().min(1).max(10).default(3).describe("Number of questions (1-10)"),
  },
  async ({ threat_id, threat_type, difficulty, count }) => {
    const result = await generateTrainingQuestions(threat_id, threat_type, difficulty, count);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_training_for_threat",
  "Get specific training content for a particular threat",
  {
    threat_id: z.string().describe("Threat ID to get training for"),
  },
  async ({ threat_id }) => {
    const result = await getTrainingForThreat(threat_id);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_security_awareness_brief",
  "Generate a security awareness briefing based on current threat landscape",
  {},
  async () => {
    const result = await getSecurityAwarenessBrief();
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "start_training_session",
  "Start an interactive training session",
  {
    threat_id: z.string().optional().describe("Threat ID for context"),
    difficulty: z.enum(["beginner", "intermediate", "advanced", "all"]).default("intermediate").describe("Difficulty level"),
    session_type: z.string().default("general").describe("Session type / threat category"),
  },
  async ({ threat_id, difficulty, session_type }) => {
    const result = await startTrainingSession(threat_id, difficulty, session_type);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "submit_training_answer",
  "Submit an answer to a training question and optionally get the next question",
  {
    session_id: z.string().describe("Training session ID"),
    answer: z.string().describe("Your answer to the question"),
    request_next: z.boolean().default(true).describe("Whether to return the next question"),
  },
  async ({ session_id, answer, request_next }) => {
    const result = await submitTrainingAnswer(session_id, answer, request_next);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_training_hint",
  "Get a hint for the current training question",
  {
    session_id: z.string().describe("Training session ID"),
  },
  async ({ session_id }) => {
    const result = await getTrainingHint(session_id);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "get_training_session_status",
  "Get the current status of a training session",
  {
    session_id: z.string().describe("Training session ID"),
  },
  async ({ session_id }) => {
    const result = await getTrainingSessionStatus(session_id);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

// --- Start server ---

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
