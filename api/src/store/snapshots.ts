import fs from "node:fs";
import path from "node:path";
import type { ClusterSummary, Recommendation, Snapshot } from "../types.js";

type StoredSnapshot = {
  id: string;
  createdAt: string;
  summary: ClusterSummary;
  recommendations: Recommendation[];
};

export class SnapshotStore {
  private filePath: string;
  private snapshots: StoredSnapshot[] = [];
  private retentionDays: number;

  constructor(dataDir: string, retentionDays = 2) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, "snapshots.json");
    this.retentionDays = Math.max(1, retentionDays);
    this.load();
    this.prune();
    this.persist();
  }

  getRetentionDays(): number {
    return this.retentionDays;
  }

  setRetentionDays(days: number): number {
    this.retentionDays = Math.max(1, days);
    this.prune();
    this.persist();
    return this.retentionDays;
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf8");
        this.snapshots = JSON.parse(raw) as StoredSnapshot[];
      }
    } catch {
      this.snapshots = [];
    }
  }

  private cutoffMs(): number {
    return Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
  }

  private prune(): void {
    const cutoff = this.cutoffMs();
    this.snapshots = this.snapshots.filter((s) => {
      const t = Date.parse(s.createdAt);
      return Number.isFinite(t) && t >= cutoff;
    });
  }

  private persist(): void {
    fs.writeFileSync(this.filePath, JSON.stringify(this.snapshots, null, 2), "utf8");
  }

  save(summary: ClusterSummary, recommendations: Recommendation[]): Snapshot {
    const id = `snap_${Date.now()}`;
    const createdAt = new Date().toISOString();
    const snap: StoredSnapshot = { id, createdAt, summary, recommendations };
    this.snapshots.unshift(snap);
    this.prune();
    this.persist();
    return {
      id,
      createdAt,
      summary,
      recommendationCount: recommendations.length,
      recommendations,
    };
  }

  list(limit = 20): Omit<Snapshot, "recommendations">[] {
    this.prune();
    return this.snapshots.slice(0, limit).map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      summary: s.summary,
      recommendationCount: s.recommendations.length,
    }));
  }

  get(id: string): Snapshot | null {
    this.prune();
    const s = this.snapshots.find((x) => x.id === id);
    if (!s) return null;
    return {
      id: s.id,
      createdAt: s.createdAt,
      summary: s.summary,
      recommendationCount: s.recommendations.length,
      recommendations: s.recommendations,
    };
  }
}
