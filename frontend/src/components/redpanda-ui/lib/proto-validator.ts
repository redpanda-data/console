import { createValidator, type Validator, type ValidatorOptions } from '@bufbuild/protovalidate';
import { RE2JS } from '@bufbuild/re2';

// WARNING: CEL can build patterns from user input; keep the compiled-pattern cache bounded.
const patterns = new Map<string, RE2JS>();
const patternLimit = 1024;

function matchRegex(pattern: string, against: string) {
  let compiled = patterns.get(pattern);
  if (compiled === undefined) {
    compiled = RE2JS.compile(pattern);
    if (patterns.size >= patternLimit) {
      patterns.clear();
    }
    patterns.set(pattern, compiled);
  }
  return compiled.test(against);
}

/** Use fixed RE2 for schema regexes while preserving caller-supplied validation options. */
export function createProtoValidator(options?: ValidatorOptions) {
  // WARNING: Keep the fixed matcher for copied registry consumers that do not inherit workspace overrides.
  const validator: Validator = createValidator({ ...options, regexMatch: options?.regexMatch ?? matchRegex });
  return validator;
}
