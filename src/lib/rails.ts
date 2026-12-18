// Execution-rail adapter registry.
//
// A "rail" is any provider that can move funds onchain on the platform's
// behalf (MultiHopper today). Adapters implement ExecutionRail; a factory is
// registered per ProviderIntegration.provider, so adding a rail never touches
// the payment service. The interface is structural: existing classes satisfy
// it without inheritance, and existing error classes/imports stay intact.

import {
  MultiHopperClient,
  providerConfigFromRow,
  type ProviderConfig,
  type EstimateInput,
  type CreateTransferInput,
  type TransferLifecycleInput,
} from './multihopper'
import { db } from './db'

export interface ExecutionRail {
  estimate(input: EstimateInput): Promise<{ raw: unknown; quoteId?: string }>
  createTransfer(input: CreateTransferInput): Promise<{ raw: unknown; providerTransferId: string; quote?: unknown }>
  prepareTransfer(providerTransferId: string): Promise<{ raw: unknown; bundles: Record<string, unknown> }>
  confirmBroadcast(input: TransferLifecycleInput): Promise<{ raw: unknown }>
  getTransfer(providerTransferId: string): Promise<{ raw: unknown; status?: string }>
  registerWebhook(url: string, events: string[]): Promise<{ raw: unknown }>
  verifyWebhookSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean
}

export type RailFactory = (config: ProviderConfig) => ExecutionRail

const railFactories = new Map<string, RailFactory>()

export function registerExecutionRail(provider: string, factory: RailFactory): void {
  railFactories.set(provider.toUpperCase(), factory)
}

export function registeredExecutionRails(): string[] {
  return [...railFactories.keys()]
}

export function createExecutionRail(provider: string, config: ProviderConfig): ExecutionRail {
  const factory = railFactories.get(provider.toUpperCase())
  if (!factory) throw new Error(`No execution rail registered for provider: ${provider}`)
  return factory(config)
}

/// Resolve the org's configured rail integration and instantiate its adapter
/// through the factory (credential-gated: missing keys surface as
/// SetupRequiredError on the first financial call, never as a mock).
export async function executionRailForOrg(orgId: string, provider = 'MULTIHOPPER'): Promise<ExecutionRail> {
  const integration = await db.providerIntegration.findUnique({ where: { orgId_provider: { orgId, provider } } })
  return createExecutionRail(provider, providerConfigFromRow(integration))
}

// ─── Registered rails ────────────────────────────────────────────────────────
// MultiHopper is the only production rail today; the registry is the extension
// point for additional providers.
registerExecutionRail('MULTIHOPPER', (config) => new MultiHopperClient(config))
