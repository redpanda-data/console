/**
 * Copyright 2026 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { createFileRoute, useParams } from '@tanstack/react-router';
import { DEFAULT_TABLE_PAGE_SIZE } from 'components/constants';
import { isEmbedded, isFeatureFlagEnabled } from 'config';
import { lazy } from 'react';
import { z } from 'zod';

import RpConnectPipelinesDetails from '../../../components/pages/rp-connect/pipelines-details';

const PipelinePage = lazy(() => import('../../../components/pages/rp-connect/pipeline'));

// A value the router may have parsed as JSON (a label `123` arrives as a number).
const searchText = z.union([z.string(), z.number(), z.boolean()]).transform(String).optional().catch(undefined);

const searchSchema = z.object({
  pageSize: z.number().int().positive().optional().catch(DEFAULT_TABLE_PAGE_SIZE),
  page: z.number().int().nonnegative().optional().catch(0),
  // A shared step link: open the Visual tab with that step's node selected.
  view: z.enum(['visual']).optional().catch(undefined),
  step: searchText,
  stepLabel: searchText,
});

export const Route = createFileRoute('/rp-connect/$pipelineId/')({
  staticData: {
    title: 'Pipeline Details',
  },
  validateSearch: searchSchema,
  component: PipelineDetailsRoute,
});

function PipelineDetailsRoute() {
  const { pipelineId } = useParams({ from: '/rp-connect/$pipelineId/' });
  // Tier 1: enablePipelineDiagrams → new pipeline page directly
  // Tier 2: legacy form
  if (isFeatureFlagEnabled('enablePipelineDiagrams') && isEmbedded()) {
    return <PipelinePage />;
  }
  return <RpConnectPipelinesDetails matchedPath={`/rp-connect/${pipelineId}`} pipelineId={pipelineId} />;
}
