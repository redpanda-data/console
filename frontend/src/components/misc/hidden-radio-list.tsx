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

import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import type { JSX } from 'react';

import styles from './HiddenRadioList.module.scss';

export type HiddenRadioOption<ValueType> = {
  checked?: boolean;
  disabled?: boolean;
  value: ValueType;
  render: (option: HiddenRadioOption<ValueType>) => JSX.Element;
};

export type HiddenRadioListProps<ValueType> = {
  options: HiddenRadioOption<ValueType>[];
  name: string;
  label: string;
  getOptionId: (value: ValueType) => string;
  onChange: (value: ValueType) => void;
  value?: ValueType;
  disabled?: boolean;
};

export function HiddenRadioList<ValueType>({
  options,
  name,
  label,
  getOptionId,
  onChange,
  value,
  ...rest
}: HiddenRadioListProps<ValueType>) {
  const allDisabled = rest.disabled ?? false;

  const selected = options.find((option) => option.value === value || option.checked);
  return (
    <RadioGroup
      aria-label={label}
      className={styles.radioCardGroup}
      disabled={allDisabled}
      name={name}
      onValueChange={(next) => {
        const option = options.find((item) => getOptionId(item.value) === next);
        if (option && !option.disabled && !allDisabled) {
          onChange(option.value);
        }
      }}
      value={selected ? getOptionId(selected.value) : null}
    >
      {options.map((option) => (
        <Radio
          disabled={option.disabled}
          key={getOptionId(option.value)}
          render={
            <div className="cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          }
          value={getOptionId(option.value)}
        >
          {option.render({ ...option, checked: option === selected, disabled: allDisabled || option.disabled })}
        </Radio>
      ))}
    </RadioGroup>
  );
}
