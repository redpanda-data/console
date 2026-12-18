/**
 * The member of the numeric enum `enumObject` whose value is `value`, or undefined.
 *
 * Use it where a number or a select's string value becomes an enum, including the
 * second generated copy of a proto enum that the controlplane types bundle, which
 * TypeScript treats as a different enum.
 */
export function toEnumMember<E extends number>(enumObject: Record<string, string | E>, value: unknown): E | undefined {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Object.values(enumObject).find((member): member is E => typeof member === 'number' && member === number);
}
