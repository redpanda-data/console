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
import type { TopicMessage } from 'state/rest-interfaces';

import { SaveMessagesDialog } from './save-messages-dialog';

const message: TopicMessage = {
  partitionID: 0,
  offset: 42,
  timestamp: 0,
  compression: 'uncompressed',
  isTransactional: false,
  headers: [],
  key: { payload: null, isPayloadNull: true, encoding: 'null', schemaId: 0, size: 0 },
  value: { payload: null, isPayloadNull: true, encoding: 'null', schemaId: 0, size: 0 },
  keyJson: '',
  valueJson: '',
  keyBinHexPreview: '',
  valueBinHexPreview: '',
};

beforeEach(() => {
  rs.useFakeTimers();
});

afterEach(() => {
  rs.useRealTimers();
  rs.restoreAllMocks();
});

function saveAndCloseDialog(format: string) {
  const onClose = rs.fn();
  const { unmount } = render(
    <SaveMessagesDialog messages={[message]} onClose={onClose} onRequireRawPayload={rs.fn()} />
  );
  fireEvent.click(screen.getByRole('radio', { name: format }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Messages' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  unmount();
}

test.each([
  ['JSON', 'messages.json', 'application/json'],
  ['CSV', 'messages.csv', 'text/csv'],
])('downloads %s with an attached anchor and releases it and its URL', (format, filename, mimeType) => {
  const url = 'blob:http://localhost/message-download';
  const createObjectURL = rs.spyOn(URL, 'createObjectURL').mockReturnValue(url);
  const revokeObjectURL = rs.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const click = rs.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function verifyDownloadAnchor(
    this: HTMLAnchorElement
  ) {
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: mimeType }));
    expect(this).toBeInTheDocument();
    expect(this.href).toBe(url);
    expect(this.download).toBe(filename);
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });
  saveAndCloseDialog(format);

  expect(click).toHaveBeenCalledTimes(1);
  expect(document.querySelector(`a[download="${filename}"]`)).toBeNull();
  expect(revokeObjectURL).not.toHaveBeenCalled();

  rs.runOnlyPendingTimers();
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(url);
});
