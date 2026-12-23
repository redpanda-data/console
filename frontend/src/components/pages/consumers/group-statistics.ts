import type { GroupDescription } from '../../../state/rest-interfaces';
import { formatGroupType } from '../../ui/consumer-group/consumer-group-type';

/** Counts the groups in total, per type (classic first) and per state, in first-seen state order. */
export const computeGroupStatistics = (consumerGroups: GroupDescription[]) => {
  const byType = new Map<string, number>();
  const byState = new Map<string, number>();
  for (const group of consumerGroups) {
    byType.set(group.groupType, (byType.get(group.groupType) ?? 0) + 1);
    byState.set(group.state, (byState.get(group.state) ?? 0) + 1);
  }
  return {
    total: consumerGroups.length,
    byType: (['classic', 'consumer'] as const)
      .filter((type) => byType.has(type))
      .map((type) => ({ type, label: formatGroupType(type), count: byType.get(type) ?? 0 })),
    byState: Array.from(byState.entries()).map(([state, count]) => ({ state, count })),
  };
};
