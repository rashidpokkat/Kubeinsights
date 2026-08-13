import fs from "node:fs";
import path from "node:path";

type StoredSettings = {
  ignoredNamespaces?: string[];
  retentionDays?: number;
};

export class SettingsStore {
  private filePath: string;
  private ignoredNamespaces: string[];
  private retentionDays: number;

  constructor(dataDir: string, initialIgnored: string[], initialRetentionDays: number) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, "settings.json");
    this.ignoredNamespaces = [...new Set(initialIgnored)];
    this.retentionDays = Math.max(1, initialRetentionDays);
    this.load(initialIgnored, initialRetentionDays);
  }

  private load(fallbackIgnored: string[], fallbackRetention: number): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as StoredSettings;
        if (Array.isArray(raw.ignoredNamespaces)) {
          this.ignoredNamespaces = [...new Set(raw.ignoredNamespaces.map(String))];
        } else {
          this.ignoredNamespaces = [...new Set(fallbackIgnored)];
        }
        if (typeof raw.retentionDays === "number" && Number.isFinite(raw.retentionDays)) {
          this.retentionDays = Math.max(1, raw.retentionDays);
        } else {
          this.retentionDays = Math.max(1, fallbackRetention);
        }
        this.persist();
        return;
      }
    } catch {
      // fall through
    }
    this.ignoredNamespaces = [...new Set(fallbackIgnored)];
    this.retentionDays = Math.max(1, fallbackRetention);
    this.persist();
  }

  private persist(): void {
    const payload: StoredSettings = {
      ignoredNamespaces: this.ignoredNamespaces,
      retentionDays: this.retentionDays,
    };
    fs.writeFileSync(this.filePath, JSON.stringify(payload, null, 2), "utf8");
  }

  getIgnoredNamespaces(): string[] {
    return [...this.ignoredNamespaces];
  }

  setIgnoredNamespaces(namespaces: string[]): string[] {
    this.ignoredNamespaces = [...new Set(namespaces.map((n) => n.trim()).filter(Boolean))];
    this.persist();
    return this.getIgnoredNamespaces();
  }

  isIgnored(namespace: string): boolean {
    return this.ignoredNamespaces.includes(namespace);
  }

  getRetentionDays(): number {
    return this.retentionDays;
  }

  setRetentionDays(days: number): number {
    this.retentionDays = Math.max(1, Number(days) || 1);
    this.persist();
    return this.retentionDays;
  }
}
