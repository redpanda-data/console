import { ScramMechanism } from 'protogen/redpanda/core/admin/v2/shadow_link_pb';

import { toEnumMember } from './enum';
import { describe, expect, test } from 'bun:test';

describe('toEnumMember', () => {
  test('returns the member for a number or numeric string', () => {
    expect(toEnumMember(ScramMechanism, 1)).toBe(ScramMechanism.SCRAM_SHA_256);
    expect(toEnumMember(ScramMechanism, '2')).toBe(ScramMechanism.SCRAM_SHA_512);
    expect(toEnumMember(ScramMechanism, 0)).toBe(ScramMechanism.UNSPECIFIED);
  });

  test('returns undefined for values that are not members', () => {
    expect(toEnumMember(ScramMechanism, 3)).toBeUndefined();
    expect(toEnumMember(ScramMechanism, '')).toBeUndefined();
    expect(toEnumMember(ScramMechanism, ' ')).toBeUndefined();
    expect(toEnumMember(ScramMechanism, 'SCRAM_SHA_256')).toBeUndefined();
    expect(toEnumMember(ScramMechanism, undefined)).toBeUndefined();
    expect(toEnumMember(ScramMechanism, null)).toBeUndefined();
  });
});
