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

import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { CompressionType, type TopicMessage } from 'state/rest-interfaces';

import { SaveMessagesDialog } from './save-messages-dialog';

const message: TopicMessage = {
  partitionID: 0,
  offset: 1,
  timestamp: 1_700_000_000_000,
  compression: CompressionType.Uncompressed,
  isTransactional: false,
  headers: [],
  key: { payload: 'order-1', isPayloadNull: false, encoding: 'text', schemaId: 0, size: 7 },
  value: { payload: 'created', isPayloadNull: false, encoding: 'text', schemaId: 0, size: 7 },
  valueJson: '"created"',
  valueBinHexPreview: '',
  keyJson: '"order-1"',
  keyBinHexPreview: '',
};

beforeEach(() => {
  rs.useFakeTimers();
  rs.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
  rs.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
});

afterEach(() => {
  rs.useRealTimers();
  rs.restoreAllMocks();
});

test('releases the exported file once the download has started', () => {
  const revoke = rs.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
  render(<SaveMessagesDialog messages={[message]} onClose={rs.fn()} onRequireRawPayload={rs.fn()} />);

  fireEvent.click(screen.getByRole('button', { name: 'Save Messages' }));

  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  expect(document.querySelector('a[download]')).toBeNull();
  expect(revoke).not.toHaveBeenCalled();
  rs.runAllTimers();
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:export');
});
