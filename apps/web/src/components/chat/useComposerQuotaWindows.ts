import type {
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import { resolveProviderModelUsageWindows } from "@t3tools/shared/usageLimits";

import { useNowAfterDeadlines } from "../../hooks/useDeadline";

/**
 * The quota windows the composer's rings show for a model. Pooled hub windows depend on
 * which reported resets have passed, so they are re-resolved whenever any reported window
 * resets, even before the server sends fresh limits.
 */
export function useComposerQuotaWindows(input: {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
}): ServerProviderUsageWindow[] {
  const now = useNowAfterDeadlines(
    [
      ...input.providers.flatMap((provider) => provider.usageLimits?.windows ?? []),
      ...input.sources.flatMap((source) => [
        ...source.accounts.flatMap((account) => account.usageLimits.windows),
        ...(source.quotaAccounts ?? []).flatMap((account) => account.windows),
      ]),
    ].map((window) => Date.parse(window.resetsAt ?? "")),
  );
  return resolveProviderModelUsageWindows({ ...input, now });
}
