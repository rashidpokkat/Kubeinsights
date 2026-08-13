import type { CloudProvider } from "../types.js";

/** Static public on-demand list prices (USD/hour) for common instance types — estimates only. */
const AWS_PRICES: Record<string, number> = {
  "t3.micro": 0.0104,
  "t3.small": 0.0208,
  "t3.medium": 0.0416,
  "t3.large": 0.0832,
  "t3.xlarge": 0.1664,
  "t3.2xlarge": 0.3328,
  "m5.large": 0.096,
  "m5.xlarge": 0.192,
  "m5.2xlarge": 0.384,
  "m5.4xlarge": 0.768,
  "m6i.large": 0.096,
  "m6i.xlarge": 0.192,
  "m6i.2xlarge": 0.384,
  "c5.large": 0.085,
  "c5.xlarge": 0.17,
  "c5.2xlarge": 0.34,
  "c6i.large": 0.085,
  "c6i.xlarge": 0.17,
  "r5.large": 0.126,
  "r5.xlarge": 0.252,
  "r5.2xlarge": 0.504,
};

const GCP_PRICES: Record<string, number> = {
  "e2-micro": 0.0084,
  "e2-small": 0.0168,
  "e2-medium": 0.0336,
  "e2-standard-2": 0.067,
  "e2-standard-4": 0.134,
  "e2-standard-8": 0.268,
  "n2-standard-2": 0.0971,
  "n2-standard-4": 0.1942,
  "n2-standard-8": 0.3885,
  "n2-highmem-2": 0.1312,
  "n2-highmem-4": 0.2623,
  "c2-standard-4": 0.2088,
  "c2-standard-8": 0.4176,
};

const AZURE_PRICES: Record<string, number> = {
  "Standard_B2s": 0.0416,
  "Standard_B2ms": 0.0832,
  "Standard_D2s_v3": 0.096,
  "Standard_D4s_v3": 0.192,
  "Standard_D8s_v3": 0.384,
  "Standard_D2s_v5": 0.096,
  "Standard_D4s_v5": 0.192,
  "Standard_E2s_v3": 0.126,
  "Standard_E4s_v3": 0.252,
  "Standard_F2s_v2": 0.085,
  "Standard_F4s_v2": 0.169,
};

export interface CloudPricingProvider {
  id: CloudProvider;
  priceForInstance(instanceType: string, region: string | null): number | null;
}

class StaticPricingProvider implements CloudPricingProvider {
  constructor(
    public id: CloudProvider,
    private table: Record<string, number>
  ) {}

  priceForInstance(instanceType: string, _region: string | null): number | null {
    if (!instanceType) return null;
    return this.table[instanceType] ?? this.table[instanceType.toLowerCase()] ?? null;
  }
}

const providers: Record<Exclude<CloudProvider, "unknown">, CloudPricingProvider> = {
  aws: new StaticPricingProvider("aws", AWS_PRICES),
  gcp: new StaticPricingProvider("gcp", GCP_PRICES),
  azure: new StaticPricingProvider("azure", AZURE_PRICES),
};

export function getPricingProvider(provider: CloudProvider): CloudPricingProvider | null {
  if (provider === "unknown") return null;
  return providers[provider];
}

export function estimateNodeHourlyCost(
  provider: CloudProvider,
  instanceType: string | null,
  region: string | null
): number | null {
  if (!instanceType) return null;
  const p = getPricingProvider(provider);
  if (!p) {
    // try all tables
    for (const table of [AWS_PRICES, GCP_PRICES, AZURE_PRICES]) {
      if (table[instanceType] != null) return table[instanceType];
    }
    return null;
  }
  return p.priceForInstance(instanceType, region);
}

/** Attribute request-waste savings to cluster cost share. */
export function estimateMonthlySavingsFromCpuMemory(
  wastedCpuMillicores: number,
  wastedMemoryBytes: number,
  clusterAllocCpu: number,
  clusterAllocMem: number,
  clusterHourlyCost: number | null
): number | null {
  if (clusterHourlyCost == null || clusterHourlyCost <= 0) return null;
  if (clusterAllocCpu <= 0 && clusterAllocMem <= 0) return null;

  const cpuShare = clusterAllocCpu > 0 ? wastedCpuMillicores / clusterAllocCpu : 0;
  const memShare = clusterAllocMem > 0 ? wastedMemoryBytes / clusterAllocMem : 0;
  const share = Math.max(0, Math.min(1, Math.max(cpuShare, memShare) * 0.5 + Math.min(cpuShare, memShare) * 0.5));
  return Number((share * clusterHourlyCost * 730).toFixed(2));
}
