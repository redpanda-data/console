import React, { type JSX } from 'react';

import { toJson } from './json-utils';

const defaultLocale = 'en';
const thousandsSeperator = (1234).toLocaleString(defaultLocale)[1];
// const decimalSeperator = (0.123).toLocaleString(defaultLocale)[1];

const nbsp = '\xA0'; // non breaking space

export function numberToThousandsString(n: number): React.ReactNode {
  if (typeof n !== 'number') {
    return n;
  }

  const groups = n.toLocaleString(defaultLocale).split(thousandsSeperator);
  // Each digit group is keyed by its place value, so the units group keeps its key when the number gains a digit group.
  return groups.flatMap((digits, position) => {
    const placeValue = (groups.length - 1 - position) * 3;
    const group = <React.Fragment key={`digits-${placeValue}`}>{digits}</React.Fragment>;
    if (placeValue === 0) {
      return [group];
    }
    return [
      group,
      <span className="noSelect nbspSeparator" key={`separator-${placeValue}`}>
        {nbsp}
      </span>,
    ];
  });
}

const DefaultQuickTableOptions = {
  tableClassName: undefined as string | undefined,
  keyAlign: 'left' as 'left' | 'right' | 'center',
  valueAlign: 'left' as 'left' | 'right' | 'center',
  gapWidth: '16px' as string | number,
  gapHeight: 0 as string | number,
  keyStyle: undefined as React.CSSProperties | undefined,
  valueStyle: undefined as React.CSSProperties | undefined,
  tableStyle: undefined as React.CSSProperties | undefined,
};
type QuickTableOptions = Partial<typeof DefaultQuickTableOptions>;

// [ { key: 'a', value: 'b' } ]
// { 'key1': 'value1', 'key2': 'value2' }
// [ ['a', 'b'] ]
export function quickTable(
  data:
    | [React.ReactNode, React.ReactNode][]
    | { [key: string]: React.ReactNode }
    | { key: React.ReactNode; value: React.ReactNode }[],
  options?: QuickTableOptions
): JSX.Element;

export function quickTable(
  data:
    | { key: React.ReactNode; value: React.ReactNode }[]
    | { [key: string]: React.ReactNode }
    | [React.ReactNode, React.ReactNode][],
  options?: QuickTableOptions
): JSX.Element {
  let entries: { key: React.ReactNode; value: React.ReactNode }[];

  // plain object?
  if (typeof data === 'object' && !Array.isArray(data)) {
    // Convert to array of key value objects
    entries = Object.entries(data).map(([key, value]) => ({ key, value }));
  }
  // array of [any, any] ?
  else if (Array.isArray(data) && data.length > 0 && Array.isArray(data[0])) {
    // Convert to array of key-value objects
    entries = (data as [React.ReactNode, React.ReactNode][]).map((ar) => ({ key: ar[0], value: ar[1] }));
  }
  // already correct? array of { key:any, value:any }
  else {
    // Cast to correct type directly
    entries = data as { key: React.ReactNode; value: React.ReactNode }[];
  }

  const o = Object.assign({} as QuickTableOptions, DefaultQuickTableOptions, options);

  const showVerticalGutter = (typeof o.gapHeight === 'number' && o.gapHeight > 0) || typeof o.gapHeight === 'string';
  const classNames = [o.tableClassName, 'quickTable'].joinStr(' ');

  return (
    <table className={classNames} style={o.tableStyle}>
      <tbody>
        {entries.map((obj, i) => (
          <React.Fragment key={`${toSafeString(obj.key)}-${i}`}>
            <tr>
              <td className="keyCell" style={{ textAlign: o.keyAlign, ...o.keyStyle }}>
                {React.isValidElement(obj.key) ? obj.key : toSafeString(obj.key)}
              </td>
              <td style={{ minWidth: '0px', width: o.gapWidth, padding: '0px' }} />
              <td className="valueCell" style={{ textAlign: o.valueAlign, ...o.valueStyle }}>
                {React.isValidElement(obj.value) ? obj.value : toSafeString(obj.value)}
              </td>
            </tr>

            {showVerticalGutter && i < entries.length - 1 && (
              <tr>
                <td style={{ padding: 0, paddingBottom: o.gapHeight }} />
              </tr>
            )}
          </React.Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function toSafeString(x: unknown): string {
  if (typeof x === 'undefined' || x === null) {
    return '';
  }
  if (typeof x === 'string') {
    return x;
  }
  if (typeof x === 'boolean' || typeof x === 'number') {
    return String(x);
  }
  return toJson(x);
}

export function objToKv(obj: Record<string, unknown>): { key: string; value: unknown }[] {
  const ar = [] as { key: string; value: unknown }[];
  for (const k in obj) {
    if (Object.hasOwn(obj, k)) {
      ar.push({ key: k, value: obj[k] });
    }
  }
  return ar;
}
