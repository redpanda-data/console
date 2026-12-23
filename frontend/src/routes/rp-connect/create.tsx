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
import { lazy } from 'react';
import { z } from 'zod';

const PipelinePage = lazy(() => import('../../components/pages/rp-connect/pipeline'));

const searchSchema = z.object({
  serverless: z.string().optional().catch(undefined),
});

export const Route = createFileRoute('/rp-connect/create')({
  staticData: {
    title: 'Create Pipeline',
    // The pipeline page draws its own title bar.
    breadcrumbOnlyHeader: true,
  },
  validateSearch: searchSchema,
  component: PipelinePage,
});
