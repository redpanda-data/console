/**
 * Copyright 2022 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

// biome-ignore-all lint/suspicious/noShadow: Array prototype extensions intentionally use generic type parameters that shadow the interface definition

export {};

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: leave as interface due to type checker
  interface Array<T> {
    all<T>(this: T[], selector: (x: T) => boolean): boolean;

    any<T>(this: T[], selector: (x: T) => boolean): boolean;

    count<T>(this: T[], selector: (x: T) => boolean): number;

    /** returns a new array containing only distinct elements */
    distinct<T>(this: T[], keySelector?: (x: T) => unknown): T[];

    /**
     * returns a copy containing all elements except for those that are also in 'other'
     */
    except<T>(this: T[], other: T[]): T[];
    filterFalsy<T>(this: (T | null | undefined)[]): T[];

    filterNull<T>(this: (T | null | undefined)[]): T[];

    first<T>(this: T[], selector?: (x: T) => boolean): T | undefined;

    genericJoin<T>(this: T[], getSeparator: (last: T, current: T, index: number) => T): T[];

    /** group elements into a Map<> using the given key selector */
    groupBy<T, K>(this: T[], selector: (x: T) => K): Map<K, T[]>;
    /** groups elements (into an array of groups) using the given key selector */
    groupInto<T, K>(this: T[], selector: (x: T) => K): { key: K; items: T[] }[];

    /**
     * returns an array containing all elements that are present in both this and the other array
     */
    intersection<T>(this: T[], other: T[]): T[];

    isEqual(this: string[], other: string[]): boolean;
    /**
     * Like normal .join() but skips over empty, null, and undefined
     */
    joinStr(this: (string | null | undefined)[], separator: string): string;
    last<T>(this: T[], selector?: (x: T) => boolean): T | undefined;
    max<T>(this: T[], selector: (x: T) => number): number;
    maxBy<T>(this: T[], selector: (x: T) => number): T | undefined;
    min<T>(this: T[], selector: (x: T) => number): number;
    minBy<T>(this: T[], selector: (x: T) => number): T | undefined;

    orderBy<T>(this: T[], getElementOrder: (item: T) => number): T[];
    pushDistinct<T>(this: T[], ...elements: T[]): void;
    remove(obj: T): boolean;
    removeAll(selector: (x: T) => boolean): number;
    sum<T>(this: T[], selector: (x: T) => number): number;

    toMap<TItem, TKey, TValue>(
      this: TItem[],
      computeKey: (item: TItem) => TKey,
      computeValue: (item: TItem) => TValue
    ): Map<TKey, TValue>;

    /**
     * Replace the content with the given data.
     * This function computes the difference and adds/removes elements in-place.
     */
    updateWith<T>(this: T[], newData: T[]): { removed: number; added: number };
  }
}

Array.prototype.remove = function remove<T>(this: T[], obj: T): boolean {
  const index = this.indexOf(obj);
  if (index === -1) {
    return false;
  }
  this.splice(index, 1);
  return true;
};

Array.prototype.removeAll = function removeAll<T>(this: T[], selector: (x: T) => boolean): number {
  let count = 0;
  for (let i = 0; i < this.length; i++) {
    if (selector(this[i])) {
      this.splice(i, 1);
      count += 1;
      i -= 1;
    }
  }
  return count;
};

Array.prototype.first = function first<T>(this: T[], selector?: (x: T) => boolean): T | undefined {
  if (!selector) {
    return this.length > 0 ? this[0] : undefined;
  }

  for (const e of this) {
    if (selector(e)) {
      return e;
    }
  }
};

Array.prototype.last = function last<T>(this: T[], selector?: (x: T) => boolean): T | undefined {
  for (let i = this.length - 1; i >= 0; i--) {
    if (!selector || selector(this[i])) {
      return this[i];
    }
  }
};

Array.prototype.count = function count<T>(this: T[], selector: (x: T) => boolean) {
  return this.reduce((pre, cur) => (selector(cur) ? pre + 1 : pre), 0);
};

Array.prototype.sum = function sum<T>(this: T[], selector: (x: T) => number) {
  return this.reduce((pre, cur) => pre + selector(cur), 0);
};

Array.prototype.min = function min<T>(this: T[], selector: (x: T) => number) {
  let cur = Number.POSITIVE_INFINITY;

  for (let i = 0; i < this.length; i++) {
    const value = selector(this[i]);
    if (value < cur) {
      cur = value;
    }
  }

  return cur;
};

Array.prototype.max = function max<T>(this: T[], selector: (x: T) => number) {
  let cur = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < this.length; i++) {
    const value = selector(this[i]);
    if (value > cur) {
      cur = value;
    }
  }

  return cur;
};

Array.prototype.minBy = function minBy<T>(this: T[], selector: (x: T) => number) {
  if (this.length === 0) {
    return;
  }

  let bestIndex = 0;
  let bestVal = selector(this[0]);

  for (let i = 1; i < this.length; i++) {
    const x = selector(this[i]);
    if (x < bestVal) {
      bestIndex = i;
      bestVal = x;
    }
  }

  return this[bestIndex];
};

Array.prototype.maxBy = function maxBy<T>(this: T[], selector: (x: T) => number) {
  if (this.length === 0) {
    return;
  }

  let bestIndex = 0;
  let bestVal = selector(this[0]);

  for (let i = 1; i < this.length; i++) {
    const x = selector(this[i]);
    if (x > bestVal) {
      bestIndex = i;
      bestVal = x;
    }
  }

  return this[bestIndex];
};

Array.prototype.any = function any<T>(this: T[], selector: (x: T) => boolean) {
  return this.some(selector);
};

Array.prototype.all = function all<T>(this: T[], selector: (x: T) => boolean) {
  return this.every(selector);
};

Array.prototype.groupBy = function groupBy<T, K>(this: T[], keySelector: (x: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of this) {
    const key = keySelector(item);
    const collection = map.get(key);
    if (collection) {
      collection.push(item);
    } else {
      map.set(key, [item]);
    }
  }
  return map;
};

Array.prototype.groupInto = function groupInto<T, K>(this: T[], keySelector: (x: T) => K): { key: K; items: T[] }[] {
  const map = this.groupBy(keySelector);

  const ar: { key: K; items: T[] }[] = [];

  map.forEach((items, key) => {
    ar.push({ key, items });
  });

  return ar;
};

Array.prototype.filterNull = function filterNull<T>(this: (T | null | undefined)[]): T[] {
  return this.filter((x) => x !== null) as T[];
};

Array.prototype.filterFalsy = function filterFalsy<T>(this: (T | null | undefined)[]): T[] {
  return this.filter(Boolean) as T[];
};

Array.prototype.updateWith = function updateWith<T>(this: T[], newData: T[]): { removed: number; added: number } {
  if (haveSameArrayItems(this, newData)) {
    return { removed: 0, added: 0 };
  }

  const added = newData.except(this);
  const removed = this.except(newData);

  this.removeAll((x) => removed.includes(x));
  for (const a of added) {
    this.push(a);
  }

  return { removed: removed.length, added: added.length };
};

Array.prototype.isEqual = function isEqual(this: string[], other: string[]): boolean {
  if (this.length === 0 && other.length === 0) {
    return true;
  }

  if (this.length !== other.length) {
    return false;
  }

  for (let i = 0; i < this.length; i++) {
    if (this[i] !== other[i]) {
      return false;
    }
  }

  return true;
};

Array.prototype.distinct = function distinct<T>(this: T[], keySelector?: (x: T) => unknown): T[] {
  if (!keySelector) {
    return [...new Set(this)];
  }

  const set = new Set<unknown>();
  const ar: T[] = [];

  for (const item of this) {
    const key = keySelector(item);
    if (!set.has(key)) {
      set.add(key);
      ar.push(item);
    }
  }

  return ar;
};

Array.prototype.pushDistinct = function pushDistinct<T>(this: T[], ...elements: T[]): void {
  if (this.length + elements.length > 50) {
    const s = new Set(this);
    for (const e of elements) {
      if (!s.has(e)) {
        this.push(e);
      }
    }
  } else {
    for (const e of elements) {
      if (!this.includes(e)) {
        this.push(e);
      }
    }
  }
};

Array.prototype.intersection = function intersection<T>(this: T[], other: T[]): T[] {
  const thisSet = new Set<T>(this);
  const results: T[] = [];
  for (const e of other) {
    if (thisSet.has(e)) {
      results.push(e);
    }
  }
  return results;
};

Array.prototype.except = function except<T>(this: T[], other: T[]): T[] {
  const ar: T[] = [];
  const otherSet = new Set<T>(other);
  for (const e of this) {
    if (otherSet.has(e)) {
      continue;
    }
    ar.push(e);
  }
  return ar;
};

Array.prototype.genericJoin = function genericJoin<T>(
  this: T[],
  getSeparator: (last: T, current: T, index: number) => T
): T[] {
  const ar: T[] = [];
  for (let i = 1; i < this.length; i++) {
    const last = this[i - 1];
    const current = this[i];

    const separator = getSeparator(last, current, i);

    ar.push(last, separator);
  }

  // add final element
  const lastElement = this.at(-1);
  if (lastElement !== undefined) {
    ar.push(lastElement);
  }

  return ar;
};

Array.prototype.toMap = function toMap<TItem, TKey, TValue>(
  this: TItem[],
  computeKey: (item: TItem) => TKey,
  computeValue: (item: TItem) => TValue
): Map<TKey, TValue> {
  const map = new Map<TKey, TValue>();

  for (const item of this) {
    const key = computeKey(item);
    const value = computeValue(item);
    map.set(key, value);
  }

  return map;
};

Array.prototype.joinStr = function joinStr(this: (string | null | undefined)[], separator: string): string {
  let r = '';
  for (const str of this) {
    if (str === null || str === undefined || str === '') {
      continue;
    }

    if (r.length === 0) {
      r = str;
    } else {
      r += separator + str;
    }
  }

  return r;
};

Array.prototype.orderBy = function orderBy<T>(this: T[], getElementOrder: (item: T) => number): T[] {
  const result = this.slice();

  const elementOrder = new Map<T, number>();
  for (const e of this) {
    elementOrder.set(e, getElementOrder(e));
  }

  result.sort((a, b) => {
    const orderA = elementOrder.get(a);
    if (typeof orderA === 'undefined') {
      return 0;
    }

    const orderB = elementOrder.get(b);
    if (typeof orderB === 'undefined') {
      return 0;
    }

    return orderA - orderB;
  });

  return result;
};

function haveSameArrayItems<T>(current: T[], next: T[]): boolean {
  if (current.length !== next.length) {
    return false;
  }
  for (let index = 0; index < current.length; index++) {
    if (current[index] !== next[index]) {
      return false;
    }
  }
  return true;
}
