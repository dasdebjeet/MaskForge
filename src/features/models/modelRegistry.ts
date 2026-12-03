import {
  checkModelLicense,
  type ModelAdapter,
  type ModelDescriptor,
} from "./modelTypes";

const adapters = new Map<string, ModelAdapter>();

export class ModelLicenseError extends Error {
  constructor(model: ModelDescriptor) {
    const check = checkModelLicense(model.license);
    super(
      `Model "${model.id}" is not eligible for built-in integration. `
      + (check.missing.length ? `Missing license evidence: ${check.missing.join(", ")}. ` : "")
      + (check.incompatible.length ? `Non-permissive or unapproved terms: ${check.incompatible.join(", ")}.` : ""),
    );
    this.name = "ModelLicenseError";
  }
}

export function registerModelAdapter(adapter: ModelAdapter): void {
  const { descriptor } = adapter;
  if (!descriptor.id.trim()) throw new Error("A model adapter must have a stable id.");
  if (!checkModelLicense(descriptor.license).eligible) throw new ModelLicenseError(descriptor);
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
