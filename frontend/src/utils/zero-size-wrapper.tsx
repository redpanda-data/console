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

import type { CSSProperties, PropsWithChildren } from 'react';

const BASE_STYLE: CSSProperties = {
  display: 'inline-flex',
  width: '0px',
  height: '0px',
  transform: 'translateY(-0.5px)',
  justifyContent: 'center',
  alignItems: 'center',
};

type ZeroSizeWrapperProps = PropsWithChildren<
  Pick<CSSProperties, 'alignItems' | 'height' | 'justifyContent' | 'transform' | 'width'> & {
    positionContentAbsolute?: boolean;
    wrapperStyle?: CSSProperties;
  }
>;

export const ZeroSizeWrapper = ({ children, positionContentAbsolute, wrapperStyle, ...box }: ZeroSizeWrapperProps) => (
  <span className="verticalCenter" style={{ ...BASE_STYLE, ...box, ...wrapperStyle }}>
    <span style={positionContentAbsolute ? { position: 'absolute' } : undefined}>{children}</span>
  </span>
);
