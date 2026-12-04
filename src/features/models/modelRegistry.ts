import {
  checkModelLicense,
  type LicensePolicyOptions,
  type ModelAdapter,
  type ModelDescriptor,
} from "./modelTypes";
import type { InteractiveModelProvider } from "./sam21Adapter";

const adapters = new Map<string, ModelAdapter>();
const interactiveProviders = new Map<string, InteractiveModelProvider>();

export class ModelLicenseError extends Error {
  constructor(model: ModelDescriptor, policy: LicensePolicyOptions = {}) {
    const check = checkModelLicense(model.license, policy);
    super(
      `Model "${model.id}" is not eligible for this integration policy. `
      + (check.missing.length ? `Missing license evidence: ${check.missing.join(", ")}. ` : "")
      + (check.incompatible.length ? `Unapproved or restricted terms: ${check.incompatible.join(", ")}. ` : "")
      + (check.copyleft.length && !policy.allowCopyleft
        ? `Copyleft terms require explicit opt-in: ${check.copyleft.join(", ")}.`
        : ""),
    );
    this.name = "ModelLicenseError";
  }
}

/**
 * Permissive adapters are accepted by default. Copyleft adapters require an
 * explicit opt-in after their integration and distribution obligations are reviewed.
 */
export function registerModelAdapter(
  adapter: ModelAdapter,
  policy: LicensePolicyOptions = {},
): void {
  const { descriptor } = adapter;
  if (!descriptor.id.trim()) throw new Error("A model adapter must have a stable id.");
  if (!checkModelLicense(descriptor.license, policy).eligible) {
    throw new ModelLicenseError(descriptor, policy);
  }
  if (descriptor.availability !== "available") {
    throw new Error(`Model "${descriptor.id}" is not marked available.`);
  }
  if (adapters.has(descriptor.id)) {
    throw new Error(`A model adapter with id "${descriptor.id}" is already registered.`);
  }
  adapters.set(descriptor.id, adapter);
}

export function getModelAdapter(id: string): ModelAdapter | undefined {
  return adapters.get(id);
}

export function listModelAdapters(): ModelDescriptor[] {
  return Array.from(adapters.values(), (adapter) => adapter.descriptor);
}

export async function disposeModelAdapters(): Promise<void> {
  const current = Array.from(adapters.values());
  adapters.clear();
  await Promise.all(current.map((adapter) => adapter.dispose()));
}


/**
 * Promptable browser models use a separate provider registry because their
 * worker retains image embeddings and accepts incremental prompts, unlike the
 * batch tensor-based ModelAdapter contract.
 */
export function registerInteractiveModelProvider(provider: InteractiveModelProvider): void {
  const id = provider.descriptor.id.trim();
  if (!id) throw new Error("An interactive model provider must have a stable id.");
  if (interactiveProviders.has(id)) {
    if (interactiveProviders.get(id) === provider) return;
    throw new Error(`An interactive model provider with id "${id}" is already registered.`);
  }
  interactiveProviders.set(id, provider);
}

export function getInteractiveModelProvider(id: string): InteractiveModelProvider | undefined {
  return interactiveProviders.get(id);
}

export function listInteractiveModelProviders(): InteractiveModelProvider[] {
  return Array.from(interactiveProviders.values());
}
