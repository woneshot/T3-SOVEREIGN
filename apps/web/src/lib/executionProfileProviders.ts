import type { ServerProvider } from "@t3tools/contracts";

export function withKnownWorkspaceModels(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> {
  return providers.map((provider) => {
    const known = new Map(provider.models.map((model) => [model.slug, model]));
    for (const snapshot of provider.workspaceSnapshots ?? []) {
      for (const model of snapshot.models ?? []) {
        if (!known.has(model.slug)) known.set(model.slug, model);
      }
    }
    return known.size === provider.models.length
      ? provider
      : { ...provider, models: [...known.values()] };
  });
}
