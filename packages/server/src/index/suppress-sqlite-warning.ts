// Side-effect module: drops Node 24's one `ExperimentalWarning` for `node:sqlite`; all other warnings pass through.
type WarningArgs = [
  warning: string | Error,
  typeOrOptions?: string | NodeJS.EmitWarningOptions | NodeJS.EmitWarningOptions["ctor"],
  ...rest: unknown[]
];

function warningType(warning: WarningArgs[0], typeOrOptions: WarningArgs[1]): string | undefined {
  // Known-union narrowing over the emitWarning overloads.
  if (typeof warning !== "string") {
    return warning.name;
  }
  return typeOrOptions === undefined || typeof typeOrOptions === "string"
    ? typeOrOptions
    : typeof typeOrOptions === "function"
      ? undefined
      : typeOrOptions.type;
}

export const isSqliteExperimentalWarning = (warning: WarningArgs[0], typeOrOptions: WarningArgs[1]): boolean =>
  warningType(warning, typeOrOptions) === "ExperimentalWarning" &&
  /\bSQLite\b/i.test(typeof warning === "string" ? warning : warning.message);

const original = process.emitWarning.bind(process);
process.emitWarning = (...args: WarningArgs) => {
  if (!isSqliteExperimentalWarning(args[0], args[1])) {
    Reflect.apply(original, process, args);
  }
};
