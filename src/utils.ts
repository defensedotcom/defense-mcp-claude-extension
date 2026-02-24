export function formatDateForApi(dt: Date): string {
  return dt.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function getDateRangeFilters(daysBack: number): Record<string, string> {
  // Use Date.now() for explicit UTC timestamp consistency with Python implementations
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const cutoff = new Date(nowMs - daysBack * 24 * 60 * 60 * 1000);

  return {
    "filter[after]": formatDateForApi(cutoff),
    "filter[before]": formatDateForApi(now),
  };
}

export function parseRfc3339Date(dateString: string): Date | null {
  if (!dateString) return null;

  try {
    const dt = new Date(dateString);
    if (isNaN(dt.getTime())) {
      // Fallback: strip timezone info and parse base date
      const baseDate = dateString.split("+")[0].split("Z")[0].split(".")[0];
      const fallback = new Date(baseDate + "Z");
      return isNaN(fallback.getTime()) ? null : fallback;
    }
    return dt;
  } catch {
    return null;
  }
}

const THREAT_KEYWORDS: Record<string, Set<string>> = {
  ransomware: new Set(["ransomware", "encrypt", "ransom", "crypto"]),
  malware: new Set(["malware", "virus", "trojan", "worm", "backdoor"]),
  phishing: new Set(["phish", "email", "social engineer", "spam"]),
  vulnerability_management: new Set([
    "vulnerability",
    "cve",
    "patch",
    "exploit",
    "rce",
    "dos",
  ]),
  network_security: new Set(["tcp", "smb", "network", "protocol", "server"]),
};

export function categorizeThreat(content: string): string {
  const contentLower = content.toLowerCase();

  for (const [category, keywords] of Object.entries(THREAT_KEYWORDS)) {
    for (const keyword of keywords) {
      if (contentLower.includes(keyword)) {
        return category;
      }
    }
  }

  return "general";
}
