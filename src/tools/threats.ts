import { getDefenseClient } from "../client.js";
import { getDateRangeFilters, parseRfc3339Date } from "../utils.js";
import { normalizeSourceType } from "../config.js";
import type { DetectionData } from "../types.js";

export async function getBiggestRisks(): Promise<Record<string, unknown>> {
  try {
    const client = getDefenseClient();

    const criticalThreats = await client.getThreats(
      { risk_score: "critical" },
      true
    );
    const highThreats = await client.getThreats(
      { risk_score: "high" },
      true
    );

    const allThreats = [
      ...((criticalThreats.results ?? []) as Record<string, unknown>[]),
      ...((highThreats.results ?? []) as Record<string, unknown>[]),
    ];

    // Deduplicate by ID
    const seen = new Map<string, Record<string, unknown>>();
    for (const threat of allThreats) {
      const id = threat.id as string;
      if (id && !seen.has(id)) {
        seen.set(id, threat);
      }
    }
    const uniqueThreats = Array.from(seen.values());

    if (uniqueThreats.length === 0) {
      return {
        threats: [],
        message:
          "No critical or high-risk threats found in your environment.",
        total_count: 0,
      };
    }

    const sorted = uniqueThreats.sort((a, b) => {
      const riskA = a.risk_score === "critical" ? 0 : 1;
      const riskB = b.risk_score === "critical" ? 0 : 1;
      if (riskA !== riskB) return riskA - riskB;
      return ((b.assets_count as number) ?? 0) - ((a.assets_count as number) ?? 0);
    });

    const topThreats = sorted.slice(0, 5);

    return {
      threats: topThreats,
      message: `Found ${topThreats.length} top threats out of ${uniqueThreats.length} total high/critical threats.`,
      total_count: uniqueThreats.length,
      pages_checked: `Critical: ${criticalThreats.total_pages ?? 1}, High: ${highThreats.total_pages ?? 1}`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Unexpected error: ${msg}`, threats: [] };
  }
}

export async function getThreatToRemediateFirst(
  days: number = 1
): Promise<Record<string, unknown>> {
  // Note: days parameter is not currently used but is included for API consistency
  // with Python implementations (defense_mcp_standalone, defense_mcp_streamable)
  void days;
  try {
    const client = getDefenseClient();
    const allThreats = await client.getThreats(undefined, true);
    const threatsList = (allThreats.results ?? []) as Record<string, unknown>[];

    const unremediated = threatsList.filter(
      (t) => t.aasm_state === "detected"
    );

    const riskOrder: Record<string, number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1,
    };

    const sorted = unremediated.sort((a, b) => {
      const riskA = riskOrder[(a.risk_score as string) ?? "low"] ?? 0;
      const riskB = riskOrder[(b.risk_score as string) ?? "low"] ?? 0;
      if (riskB !== riskA) return riskB - riskA;
      return ((b.assets_count as number) ?? 0) - ((a.assets_count as number) ?? 0);
    });

    return {
      threats: sorted.length > 0 ? [sorted[0]] : [],
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get threat to remediate first: ${msg}`, threats: [] };
  }
}

export async function getNewThreats(
  days: number = 1
): Promise<Record<string, unknown>> {
  if (days < 1 || days > 365) {
    return {
      error: "Days parameter must be between 1 and 365",
      threats: [],
    };
  }

  try {
    const client = getDefenseClient();
    const dateFilters = getDateRangeFilters(days);
    const response = await client.getThreats(dateFilters, true);
    const recentThreats = (response.results ?? []) as Record<string, unknown>[];

    // Sort by creation date (newest first)
    recentThreats.sort((a, b) => {
      const dateA = (a.created_at as string) ?? "";
      const dateB = (b.created_at as string) ?? "";
      return dateB.localeCompare(dateA);
    });

    const cutoffDate = new Date(
      Date.now() - days * 24 * 60 * 60 * 1000
    );

    const result: Record<string, unknown> = {
      threats: recentThreats,
      total_count: recentThreats.length,
      days_requested: days,
      cutoff_date: cutoffDate.toISOString(),
      pages_fetched: response.total_pages ?? "unknown",
      filtering_method: "server_side_date_filters",
    };

    if (recentThreats.length === 0) {
      result.message = `No threats found in the last ${days} days using server-side date filters`;
    } else {
      const newestDate =
        (recentThreats[0].created_at as string) ?? "unknown";
      result.message = `Found ${recentThreats.length} threats from the last ${days} days (newest: ${newestDate})`;
    }

    return result;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get new threats: ${msg}`, threats: [] };
  }
}

export async function getLatestDetections(
  days: number = 1,
  threatId?: string
): Promise<Record<string, unknown>> {
  if (days < 1 || days > 365) {
    return {
      error: "Days parameter must be between 1 and 365",
      detections: [],
    };
  }

  try {
    const client = getDefenseClient();
    const recentDetections: DetectionData[] = [];
    const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    let targetThreatTotalDetections: number | null = null;
    let targetThreatTitle: string | null = null;
    let targetThreatRiskScore: string | null = null;

    if (threatId) {
      const threat = await client.getThreatById(threatId);
      if (!threat) {
        return { error: `Threat ${threatId} not found`, detections: [] };
      }

      targetThreatTotalDetections = (threat.detections_count as number) ?? 0;
      targetThreatTitle = (threat.title as string) ?? null;
      targetThreatRiskScore = (threat.risk_score as string) ?? null;

      // detections are newest-first; stop once a page crosses the cutoff
      let page = 1;
      while (page <= 1000) {
        const detectionsData = await client.fetchSubResource(
          threatId,
          "detections",
          page
        );
        const detections = (detectionsData.results ?? []) as Record<
          string,
          unknown
        >[];
        if (detections.length === 0) break;

        let pageCrossedCutoff = false;
        for (const detection of detections) {
          const createdAtStr = detection.created_at as string | undefined;
          if (!createdAtStr) continue;

          const detectionDate = parseRfc3339Date(createdAtStr);
          if (!detectionDate || detectionDate < cutoffDate) {
            pageCrossedCutoff = true;
            continue;
          }

          recentDetections.push({
            id: detection.id as string,
            created_at: detection.created_at as string,
            updated_at: detection.updated_at as string,
            assets_count: (detection.assets_count as number) ?? 0,
            users_count: (detection.users_count as number) ?? 0,
            threat_id: threatId,
            threat_title: targetThreatTitle ?? undefined,
            threat_risk_score: targetThreatRiskScore ?? undefined,
          });
        }

        const totalPages = (detectionsData.total_pages as number) ?? 1;
        if (pageCrossedCutoff || page >= totalPages) break;
        page++;
      }
    } else {
      // API after/before filter by threat creation date, so filter detections client-side
      const resp = await client.getThreats(
        { "filter[aasm_state]": "detected" },
        true
      );
      const allThreats = (resp.results ?? []) as Record<string, unknown>[];

      for (const threat of allThreats) {
        const latestDetection = threat.latest_detection as
          | Record<string, unknown>
          | undefined;
        if (!latestDetection) continue;

        const createdAtStr = latestDetection.created_at as string | undefined;
        if (!createdAtStr) continue;

        const detectionDate = parseRfc3339Date(createdAtStr);
        if (detectionDate && detectionDate >= cutoffDate) {
          recentDetections.push({
            id: latestDetection.id as string,
            created_at: latestDetection.created_at as string,
            updated_at: latestDetection.updated_at as string,
            assets_count: (latestDetection.assets_count as number) ?? 0,
            users_count: (latestDetection.users_count as number) ?? 0,
            threat_id: threat.id as string,
            threat_title: threat.title as string,
            threat_risk_score: threat.risk_score as string,
          });
        }
      }
    }

    recentDetections.sort((a, b) =>
      (b.created_at ?? "").localeCompare(a.created_at ?? "")
    );

    const filteringMethod = threatId
      ? "per_threat_detections_endpoint"
      : "open_threats_scan_latest_detection_filter";

    const result: Record<string, unknown> = {
      detections: recentDetections,
      total_count: recentDetections.length,
      days_requested: days,
      cutoff_date: cutoffDate.toISOString(),
      filtering_method: filteringMethod,
      message: `Found ${recentDetections.length} latest detection events from the last ${days} days.`,
    };

    if (threatId) {
      result.threat_context = {
        id: threatId,
        title: targetThreatTitle,
        risk_score: targetThreatRiskScore,
        total_detections_on_threat: targetThreatTotalDetections,
        message: `Total detections for threat '${targetThreatTitle}' (ID: ${threatId}): ${targetThreatTotalDetections}.`,
      };
      if (
        targetThreatTotalDetections !== null &&
        recentDetections.length === 0
      ) {
        result.message = `No new detections for threat '${targetThreatTitle}' (ID: ${threatId}) in the last ${days} days, but it has ${targetThreatTotalDetections} total detections.`;
      }
    }

    return result;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get latest detections: ${msg}`, detections: [] };
  }
}

export async function getThreatsByAssignee(
  assigneeEmail: string
): Promise<Record<string, unknown>> {
  try {
    const client = getDefenseClient();
    const allThreats = await client.getThreats(undefined, true);
    const threatsList = (allThreats.results ?? []) as Record<string, unknown>[];

    const assignedThreats: Record<string, unknown>[] = [];
    for (const threat of threatsList) {
      const remediations = (threat.remediations ?? []) as Record<
        string,
        unknown
      >[];
      for (const remediation of remediations) {
        if (remediation.assigned_to === assigneeEmail) {
          assignedThreats.push(threat);
          break;
        }
      }
    }

    return {
      assignee: assigneeEmail,
      total_assigned: assignedThreats.length,
      threats: assignedThreats,
      by_risk: {
        critical: assignedThreats.filter((t) => t.risk_score === "critical")
          .length,
        high: assignedThreats.filter((t) => t.risk_score === "high").length,
        medium: assignedThreats.filter((t) => t.risk_score === "medium")
          .length,
        low: assignedThreats.filter((t) => t.risk_score === "low").length,
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get threats for assignee: ${msg}` };
  }
}

export async function getThreatsBySource(
  sourceType: string,
  days: number = 7,
  state: string | null = "detected"
): Promise<Record<string, unknown>> {
  if (days < 1 || days > 365) {
    return {
      error: "Days parameter must be between 1 and 365",
      threats: [],
    };
  }

  try {
    const normalizedSource = normalizeSourceType(sourceType);
    const client = getDefenseClient();

    // Get date filters for the specified number of days
    const dateFilters = getDateRangeFilters(days);

    // Add state filter if specified (null means all states)
    const filters: Record<string, string> = { ...dateFilters };
    if (state !== null) {
      filters.aasm_state = state;
    }

    const allThreats = await client.getThreats(filters, true);
    const threatsList = (allThreats.results ?? []) as Record<string, unknown>[];

    // Client-side filter by source type (since API may not support source_type filtering)
    const sourceThreats = threatsList.filter(
      (t) => t.source_type === normalizedSource
    );

    const response: Record<string, unknown> = {
      source_type_requested: sourceType,
      source_type_normalized: normalizedSource,
      total_threats: sourceThreats.length,
      days_filtered: days,
      threats: sourceThreats,
      risk_breakdown: {
        critical: sourceThreats.filter((t) => t.risk_score === "critical")
          .length,
        high: sourceThreats.filter((t) => t.risk_score === "high").length,
        medium: sourceThreats.filter((t) => t.risk_score === "medium").length,
        low: sourceThreats.filter((t) => t.risk_score === "low").length,
      },
    };

    // Add state filter info to response
    if (state !== null) {
      response.state_filter = `${state} threats`;
    } else {
      response.state_filter = "all states";
    }

    return response;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get threats by source: ${msg}` };
  }
}

export async function searchThreatsByKeyword(
  keyword: string,
  includeDescription: boolean = true
): Promise<Record<string, unknown>> {
  try {
    const client = getDefenseClient();
    const allThreats = await client.getThreats(undefined, true);
    const threatsList = (allThreats.results ?? []) as Record<string, unknown>[];

    const keywordLower = keyword.toLowerCase();
    const matchingThreats: Record<string, unknown>[] = [];

    for (const threat of threatsList) {
      const title = ((threat.title as string) ?? "").toLowerCase();
      const description = includeDescription
        ? ((threat.description as string) ?? "").toLowerCase()
        : "";

      if (
        title.includes(keywordLower) ||
        (includeDescription && description.includes(keywordLower))
      ) {
        matchingThreats.push(threat);
      }
    }

    return {
      search_keyword: keyword,
      searched_description: includeDescription,
      total_matches: matchingThreats.length,
      threats: matchingThreats,
      match_summary: {
        critical: matchingThreats.filter((t) => t.risk_score === "critical")
          .length,
        high: matchingThreats.filter((t) => t.risk_score === "high").length,
        medium: matchingThreats.filter((t) => t.risk_score === "medium")
          .length,
        low: matchingThreats.filter((t) => t.risk_score === "low").length,
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to search threats: ${msg}` };
  }
}

export async function getThreatDetailsWithContext(
  threatId: string
): Promise<Record<string, unknown>> {
  try {
    const client = getDefenseClient();
    const threatData = await client.getThreatById(threatId);
    if (!threatData) {
      return { error: `Threat ${threatId} not found` };
    }

    const [assetsData, usersData, detectionsData] = await Promise.all([
      client.fetchSubResource(threatId, "assets"),
      client.fetchSubResource(threatId, "users"),
      client.fetchSubResource(threatId, "detections"),
    ]);

    const assets = (assetsData.results ?? []) as Record<string, unknown>[];
    const users = (usersData.results ?? []) as Record<string, unknown>[];
    const detections = (detectionsData.results ?? []) as Record<
      string,
      unknown
    >[];

    return {
      threat: threatData,
      affected_assets: {
        count: assets.length,
        assets,
      },
      affected_users: {
        count: users.length,
        users,
      },
      detections: {
        count: detections.length,
        detections,
      },
      summary: {
        threat_id: threatId,
        title: threatData.title,
        risk_score: threatData.risk_score,
        state: threatData.aasm_state,
        total_impact: {
          assets: assets.length,
          users: users.length,
          detections: detections.length,
        },
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Failed to get threat details: ${msg}` };
  }
}
