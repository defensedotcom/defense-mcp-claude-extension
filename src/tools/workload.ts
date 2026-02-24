import { getDefenseClient } from "../client.js";
import { getDateRangeFilters, parseRfc3339Date } from "../utils.js";

export async function getWorkloadAnalysis(
  days?: number
): Promise<Record<string, unknown>> {
  if (days !== undefined && (days < 1 || days > 365)) {
    return {
      error:
        "Days parameter must be between 1 and 365, or omit for all threats",
      workload: {},
    };
  }

  try {
    const client = getDefenseClient();
    let filteringMethod: string;
    let allThreatsResponse;

    if (days) {
      const dateFilters = getDateRangeFilters(days);
      allThreatsResponse = await client.getThreats(dateFilters, true);
      filteringMethod = "server_side_date_filters";
    } else {
      allThreatsResponse = await client.getThreats(undefined, true);
      filteringMethod = "all_threats";
    }

    const threatsList = (allThreatsResponse.results ?? []) as Record<
      string,
      unknown
    >[];

    const assigneeWorkload: Record<string, Record<string, number>> = {};
    let unassignedCount = 0;

    let activeThreatsCount = 0;
    const activeRiskDistribution: Record<string, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
      risk_accepted: 0,
    };
    const overallRiskAnalysis: Record<string, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
      risk_accepted: 0,
    };
    const overallStateAnalysis: Record<string, number> = {
      detected: 0,
      remediated: 0,
      false_positive: 0,
      assigned: 0,
      risk_accepted: 0,
    };

    const completeStates = [
      "remediated",
      "false_positive",
      "risk_accepted",
      "compensating_control",
    ];

    for (const threat of threatsList) {
      const riskScore = (threat.risk_score as string) ?? "low";
      const aasmState = (threat.aasm_state as string) ?? "detected";

      if (riskScore in overallRiskAnalysis) overallRiskAnalysis[riskScore]++;
      if (aasmState in overallStateAnalysis) overallStateAnalysis[aasmState]++;

      if (!completeStates.includes(aasmState)) {
        activeThreatsCount++;
        if (riskScore in activeRiskDistribution)
          activeRiskDistribution[riskScore]++;
      }

      const remediations = (threat.remediations ?? []) as Record<
        string,
        unknown
      >[];
      if (remediations.length === 0) {
        unassignedCount++;
        continue;
      }

      let assigned = false;
      for (const remediation of remediations) {
        const assignee = remediation.assigned_to as string | undefined;
        if (!assignee) continue;

        assigned = true;
        if (!assigneeWorkload[assignee]) {
          assigneeWorkload[assignee] = {
            total: 0,
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            info: 0,
            detected: 0,
            remediated: 0,
          };
        }

        const workload = assigneeWorkload[assignee];
        workload.total++;
        if (riskScore in workload) workload[riskScore]++;
        const state = (remediation.aasm_state as string) ?? "";
        workload[state === "detected" ? "detected" : "remediated"]++;
      }

      if (!assigned) unassignedCount++;
    }

    // Count active threats older than 30 days
    let threatsOlderThan30Days = 0;
    const now = new Date();

    for (const threat of threatsList) {
      const aasmState = (threat.aasm_state as string) ?? "";
      if (completeStates.includes(aasmState)) continue;

      const createdAtStr = threat.created_at as string | undefined;
      if (!createdAtStr) continue;

      const threatDate = parseRfc3339Date(createdAtStr);
      if (threatDate) {
        const diffDays =
          (now.getTime() - threatDate.getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays > 30) threatsOlderThan30Days++;
      }
    }

    const analysisScope = days ? `last ${days} days` : "all time";

    return {
      analysis_scope: analysisScope,
      filtering_method: filteringMethod,
      total_threats_analyzed: threatsList.length,
      active_threats_summary: {
        total_active_threats: activeThreatsCount,
        threats_older_than_30_days: threatsOlderThan30Days,
        risk_breakdown: activeRiskDistribution,
      },
      overall_threat_distribution: {
        risk_scores: overallRiskAnalysis,
        states: overallStateAnalysis,
      },
      workload_by_assignee: assigneeWorkload,
      unassigned_threats: unassignedCount,
      recommendations: [
        `Consider addressing the ${activeRiskDistribution.critical} critical incomplete threats immediately.`,
        `Focus on remediating the ${threatsOlderThan30Days} incomplete threats that are older than 30 days.`,
        unassignedCount > 0
          ? `Review the ${unassignedCount} unassigned threats to ensure timely remediation.`
          : "All threats are assigned or being managed.",
      ],
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      error: `Failed to analyze workload and generate dashboard view: ${msg}`,
    };
  }
}
