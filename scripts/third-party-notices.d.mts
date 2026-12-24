export type ThirdPartyNoticesOptions = {
  webPackage?: string;
  sourceNotices?: string;
  packPackage?: string;
  packageName?: string;
  bundleLabel?: string;
  webLabel?: string;
  intro?: readonly string[];
};

export function thirdPartyNotices(options?: ThirdPartyNoticesOptions): {
  name: string;
  generateBundle(this: {
    getModuleIds(): Iterable<string>;
    emitFile(file: { type: "asset"; fileName: string; source: string }): void;
  }): void;
};
