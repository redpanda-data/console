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

import { createFileRoute } from '@tanstack/react-router';
import { DEFAULT_TABLE_PAGE_SIZE } from 'components/constants';
import { lazy } from 'react';
import { z } from 'zod';

const PipelinePage = lazy(() => import('../../../components/pages/rp-connect/pipeline'));

const searchSchema = z.object({
  pageSize: z.number().int().positive().optional().catch(DEFAULT_TABLE_PAGE_SIZE),
  page: z.number().int().nonnegative().optional().catch(0),
});

export const Route = createFileRoute('/rp-connect/$pipelineId/')({
  staticData: {
    title: 'Pipeline Details',
    // The pipeline page draws its own title bar.
    breadcrumbOnlyHeader: true,
  },
  validateSearch: searchSchema,
  component: PipelinePage,
});
