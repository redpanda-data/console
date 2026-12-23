import { CalendarIcon, HashIcon, HistoryIcon, SkipBackIcon } from 'lucide-react';

import type { ReadScopeMode } from '../types';

export const READ_SCOPE_META: Record<ReadScopeMode, { label: string; description: string; icon: typeof HistoryIcon }> =
  {
    newest: { label: 'Newest', description: 'The most recent messages', icon: HistoryIcon },
    oldest: { label: 'Oldest', description: 'From the beginning of the topic', icon: SkipBackIcon },
    offset: { label: 'Offset', description: 'Start from a specific offset', icon: HashIcon },
    timestamp: { label: 'Timestamp', description: 'Start from a point in time', icon: CalendarIcon },
  };
