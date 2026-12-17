'use client';

// Copyright 2026 Redpanda Data, Inc.

import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { useFieldControl } from '@ui-sdk/react/field';
import { usePart, usePrimitive } from '@ui-sdk/react/primitive';
import { commitAgentChange } from '../../lib/commit-agent-change';
import { baseComboboxAgent } from '../../lib/primitives/base-value-agent';
import { Check, ChevronsUpDown, Plus, Search, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { buttonVariants } from '../button/variants';
import { Input, InputEnd, InputStart } from '../input';
import { Spinner } from '../spinner';
import { usePortalContainer } from '../../lib/use-portal-container';
import { cn, type PortalContentProps, type PortalRootProps, type SharedProps } from '../../lib/utils';
import {
  buildListGroups,
  type ComboboxCreateItem,
  type ComboboxListGroup,
  type ComboboxListItem,
  CREATE_ITEM_VALUE,
  canCreateOption,
  isCreateItem,
} from './combobox-utils';

export interface ComboboxOption {
  /** Arbitrary payload passed back to `renderOption` for rich item rendering. */
  data?: unknown;
  /** When true, the option is rendered but cannot be selected. */
  disabled?: boolean;
  group?: string;
  groupTestId?: string;
  label: string;
  testId?: string;
  value: string;
}

export interface ComboboxProps
  extends SharedProps,
    Pick<PortalRootProps, 'defaultOpen'>,
    Pick<PortalContentProps, 'container'> {
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: React.AriaAttributes['aria-invalid'];
  /** Names the control when no visible label points at it. Set on the inner input. */
  'aria-label'?: string | undefined;
  /** Ids of the elements that name the control, for a label the component does not render. */
  'aria-labelledby'?: string | undefined;
  className?: string | undefined;
  /** @default true - Show a clear (X) button when a value is selected */
  clearable?: boolean | undefined;
  /** Allow the user to create a new option. */
  creatable?: boolean | undefined;
  /** Verb before the typed text in the create row, as in `Create "mango"`. @default "Create" */
  createActionLabel?: string | undefined;
  /** Hint shown while `creatable` has no text to create. @default "Type to create a new {createLabel}..." */
  createHint?: React.ReactNode | undefined;
  /** Noun used in the create prompt (e.g. "option", "context"). @default "option" */
  createLabel?: string | undefined;
  disabled?: boolean | undefined;
  /** Override the "No options found." empty state. Ignored when `isLoading`. */
  emptyState?: React.ReactNode | undefined;
  /** Set on the inner input, so a sibling `<label htmlFor>` both associates with it and names it. */
  id?: string | undefined;
  inputTestId?: string | undefined;
  /** Shows an inline spinner and suppresses the empty state while async options load. */
  isLoading?: boolean | undefined;
  onChange: (value: string) => void;
  onClose?: (() => void) | undefined;
  onCreateOption?: ((value: string) => void) | undefined;
  /** Fires when the user edits the input text; drive async/remote search from here. */
  onInputValueChange?: ((value: string) => void) | undefined;
  onOpen?: (() => void) | undefined;
  options: ComboboxOption[];
  placeholder?: string | undefined;
  /** Keeps a `defaultOpen` combobox from focusing its input on mount. */
  preventAutoFocusOnOpen?: boolean | undefined;
  /** Override each option row's render. The active check icon is still rendered by the component. */
  renderOption?: ((option: ComboboxOption) => React.ReactNode) | undefined;
  /** Content for the start slot of the input. Defaults to a search icon. Pass `null` to hide. */
  start?: React.ReactNode | null | undefined;
  value?: string | undefined;
}

type InputChangeReason = ComboboxPrimitive.Root.ChangeEventReason;

const DEFAULT_START = <Search className="opacity-50" size={15} />;

const USER_INPUT_REASONS: ReadonlySet<InputChangeReason> = new Set(['input-change', 'clear-press', 'escape-key']);
const SYNC_INPUT_REASONS: ReadonlySet<InputChangeReason> = new Set(['none', 'input-clear']);

const getItemValue = (item: ComboboxListItem) => item.value;
const getItemLabel = (item: ComboboxListItem) => item.label;

const itemClassName =
  "relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-body outline-hidden data-[disabled]:pointer-events-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:opacity-50 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0";

function ComboboxOptionItem({
  option,
  renderOption,
}: {
  option: ComboboxOption;
  renderOption: ComboboxProps['renderOption'];
}) {
  return (
    <ComboboxPrimitive.Item
      className={itemClassName}
      data-slot="combobox-item"
      data-testid={option.testId}
      disabled={option.disabled}
      value={option.value}
    >
      {renderOption === undefined ? option.label : renderOption(option)}
      <Check className="ml-auto opacity-0 in-data-[selected]:opacity-100" />
    </ComboboxPrimitive.Item>
  );
}

function ComboboxCreateOptionItem({ actionLabel, item }: { actionLabel: string; item: ComboboxCreateItem }) {
  return (
    <ComboboxPrimitive.Item className={itemClassName} data-slot="combobox-create-item" value={item.value}>
      <Plus className="size-4 shrink-0" />
      <span className="truncate">
        {actionLabel} &quot;{item.label}&quot;
      </span>
    </ComboboxPrimitive.Item>
  );
}

function ComboboxGroup({
  createActionLabel,
  group,
  renderOption,
}: {
  createActionLabel: string;
  group: ComboboxListGroup;
  renderOption: ComboboxProps['renderOption'];
}) {
  return (
    <ComboboxPrimitive.Group
      className="overflow-hidden p-1 text-foreground"
      data-slot="combobox-group"
      data-testid={group.testId}
      items={group.items}
      role={group.heading === '' ? 'presentation' : 'group'}
    >
      {group.heading === '' ? null : (
        <ComboboxPrimitive.GroupLabel
          className="px-2 py-1.5 text-body-sm font-medium text-subtle"
          data-slot="combobox-group-label"
        >
          {group.heading}
        </ComboboxPrimitive.GroupLabel>
      )}
      <ComboboxPrimitive.Collection>
        {(item: ComboboxListItem) =>
          isCreateItem(item) ? (
            <ComboboxCreateOptionItem actionLabel={createActionLabel} item={item} key={item.value} />
          ) : (
            <ComboboxOptionItem key={item.value} option={item} renderOption={renderOption} />
          )
        }
      </ComboboxPrimitive.Collection>
    </ComboboxPrimitive.Group>
  );
}

function ComboboxAgentInput({
  field,
  ...props
}: ComboboxPrimitive.Input.Props & { field: ReturnType<typeof useFieldControl> }) {
  return usePart(
    baseComboboxAgent,
    'trigger',
    {},
    { render: <ComboboxPrimitive.Input {...(field ? field.props(props) : props)} /> },
    'input'
  );
}

function useComboboxValue(valueProp: string | undefined) {
  const [uncontrolledValue, setUncontrolledValue] = useState('');
  const isControlled = valueProp !== undefined;
  const [wasControlled, setWasControlled] = useState(isControlled);
  if (wasControlled !== isControlled) {
    setWasControlled(isControlled);
    if (!isControlled) {
      setUncontrolledValue('');
    }
  }
  return [valueProp ?? uncontrolledValue, setUncontrolledValue] as const;
}

function isFocusLeaving(event: React.FocusEvent, popup: HTMLElement | null) {
  return !(event.relatedTarget instanceof Node && popup?.contains(event.relatedTarget) === true);
}

function listboxLabel(ariaLabel: string | undefined, ariaLabelledBy: string | undefined) {
  return ariaLabel ?? (ariaLabelledBy !== undefined && ariaLabelledBy !== '' ? undefined : 'Suggestions');
}

export const Combobox = ({
  options,
  value: valueProp,
  onChange,
  placeholder,
  disabled: disabledProp,
  creatable,
  onCreateOption,
  createLabel = 'option',
  createActionLabel = 'Create',
  createHint,
  start = DEFAULT_START,
  clearable = true,
  className,
  onOpen,
  onClose,
  container,
  testId,
  defaultOpen = false,
  preventAutoFocusOnOpen = false,
  inputTestId,
  onInputValueChange,
  isLoading = false,
  emptyState,
  renderOption,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: ComboboxProps) => {
  const field = useFieldControl({ id });
  const disabled = disabledProp || field?.disabled;
  const portalContainer = usePortalContainer();
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ComboboxPrimitive.Root.Actions>(null);
  const highlightedValueRef = useRef<string | undefined>(undefined);
  const [open, setOpen] = useState(defaultOpen);
  const {
    value,
    selectedLabel,
    commitValue: applyValue,
    setUncontrolledValue,
  } = useComboboxSelection(valueProp, options, onChange);
  const [inputValue, setInputValue] = useComboboxInputLabel(value, selectedLabel);

  const canCreate = creatable === true && canCreateOption(options, inputValue, value);
  const { items, filter } = useComboboxItems(options, canCreate ? inputValue.trim() : undefined);
  useDefaultOpenFocus(inputRef, defaultOpen, preventAutoFocusOnOpen);

  const handle = usePrimitive(baseComboboxAgent, {
    value: value || null,
    disabled,
    items: options,
    valid: (value) => value === null || typeof value === 'string',
    onValueChange: (next, details) => commitAgentChange(() => applyValue(next ?? ''), next, details),
  });
  const commitValue = (next: string, event?: Event) => handle.api.setValue(next || null, event);

  const commitCreate = () => {
    const text = inputValue.trim();
    setInputValue(text);
    setUncontrolledValue(text);
    onChange(text);
    onCreateOption?.(text);
  };

  const handleValueChange = (nextValue: string | null, details: ComboboxPrimitive.Root.ChangeEventDetails) => {
    if (canCreate && nextValue === CREATE_ITEM_VALUE) {
      commitCreate();
      return;
    }
    const togglesOff =
      details.reason === 'item-press' && nextValue === value && !(details.event instanceof KeyboardEvent);
    if (!commitValue(togglesOff ? '' : (nextValue ?? ''), details.event)) details.cancel();
  };

  const handleInputValueChange = (nextInputValue: string, details: ComboboxPrimitive.Root.ChangeEventDetails) => {
    if (canCreate && SYNC_INPUT_REASONS.has(details.reason)) {
      return;
    }
    setInputValue(nextInputValue);
    if (USER_INPUT_REASONS.has(details.reason)) {
      onInputValueChange?.(nextInputValue);
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      onOpen?.();
    } else {
      onClose?.();
    }
  };

  const handleEnterKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (open && highlightedValueRef.current !== undefined) {
      return;
    }
    if (!(open || canCreate)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (canCreate) {
      commitCreate();
    }
  };

  const handleArrowRightKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const highlighted = highlightedValueRef.current;
    if (!open || highlighted === undefined || input.selectionStart !== input.value.length) {
      return;
    }
    const option = options.find((candidate) => candidate.value === highlighted);
    if (option === undefined || option.disabled === true) {
      return;
    }
    event.preventDefault();
    setInputValue(option.label);
    commitValue(option.value, event.nativeEvent);
    actionsRef.current?.close();
  };

  const restoreSelectedLabelOnLeave = (event: React.FocusEvent<HTMLInputElement>) => {
    if (canCreate && isFocusLeaving(event, popupRef.current)) {
      setInputValue(selectedLabel);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      handleEnterKey(event);
    } else if (event.key === 'ArrowRight') {
      handleArrowRightKey(event);
    }
  };

  const combobox = (
    <ComboboxPrimitive.Root
      actionsRef={actionsRef}
      autoHighlight
      disabled={disabled}
      filter={filter}
      id={id}
      inputValue={inputValue}
      items={items}
      itemToStringLabel={(itemValue) => (itemValue === value ? selectedLabel : itemValue)}
      onInputValueChange={handleInputValueChange}
      onItemHighlighted={(itemValue) => {
        highlightedValueRef.current = itemValue;
      }}
      onOpenChange={handleOpenChange}
      onValueChange={handleValueChange}
      open={open}
      value={value === '' ? null : value}
    >
      {comboboxInputDecoration(
        { className, clearable, disabled, inputTestId, start },
        <ComboboxAgentInput
          field={field}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          onBlur={restoreSelectedLabelOnLeave}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          ref={inputRef}
        />
      )}
      <ComboboxPopup
        ariaLabel={ariaLabel}
        ariaLabelledBy={ariaLabelledBy}
        canCreate={canCreate}
        container={container ?? portalContainer}
        creatable={creatable}
        createActionLabel={createActionLabel}
        createHint={createHint ?? `Type to create a new ${createLabel}...`}
        emptyState={emptyState}
        isLoading={isLoading}
        popupRef={popupRef}
        renderOption={renderOption}
        testId={testId}
      />
    </ComboboxPrimitive.Root>
  );
  return usePart(handle, 'root', {}, { render: () => combobox }, 'div');
};

interface ComboboxPopupProps {
  ariaLabel: ComboboxProps['aria-label'];
  ariaLabelledBy: ComboboxProps['aria-labelledby'];
  canCreate: boolean;
  container: PortalContentProps['container'];
  creatable: ComboboxProps['creatable'];
  createActionLabel: string;
  createHint: React.ReactNode;
  emptyState: React.ReactNode;
  isLoading: boolean;
  popupRef: React.Ref<HTMLDivElement>;
  renderOption: ComboboxProps['renderOption'];
  testId: SharedProps['testId'];
}

function ComboboxPopup({
  ariaLabel,
  ariaLabelledBy,
  canCreate,
  container,
  creatable,
  createActionLabel,
  createHint,
  emptyState,
  isLoading,
  popupRef,
  renderOption,
  testId,
}: ComboboxPopupProps) {
  return (
    <ComboboxPrimitive.Portal container={container}>
      <ComboboxPrimitive.Positioner className="z-50" positionMethod="fixed" sideOffset={4}>
        <ComboboxPrimitive.Popup
          aria-busy={isLoading || undefined}
          className="w-max max-w-[min(40rem,calc(100vw-2rem))] min-w-(--anchor-width) origin-(--transform-origin) overflow-hidden rounded-lg border border-input! bg-popover text-popover-foreground shadow-md transition-[opacity,transform] outline-none data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none"
          data-slot="combobox-content"
          data-testid={testId}
          ref={popupRef}
        >
          <ComboboxPrimitive.Status data-slot="combobox-status">
            {isLoading ? (
              <div className="flex items-center gap-2 px-3 py-4 text-body text-subtle">
                <Spinner className="size-4" />
                <span>Loading…</span>
              </div>
            ) : null}
          </ComboboxPrimitive.Status>
          <ComboboxPrimitive.Empty data-slot="combobox-empty">
            {isLoading || creatable === true ? null : (
              <div className="py-6 text-center text-body">{emptyState ?? 'No options found.'}</div>
            )}
          </ComboboxPrimitive.Empty>
          <ComboboxPrimitive.List
            aria-label={listboxLabel(ariaLabel, ariaLabelledBy)}
            aria-labelledby={ariaLabelledBy}
            className="max-h-[min(300px,var(--available-height))] scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none"
            data-slot="combobox-list"
          >
            {(group: ComboboxListGroup) => (
              <ComboboxGroup
                createActionLabel={createActionLabel}
                group={group}
                key={group.key}
                renderOption={renderOption}
              />
            )}
          </ComboboxPrimitive.List>
          {creatable === true && !canCreate ? (
            <div className="p-1" data-slot="combobox-create-hint">
              <div className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-body opacity-50">
                <Plus className="size-4 shrink-0 opacity-50" />
                <span className="truncate text-subtle">{createHint}</span>
              </div>
            </div>
          ) : null}
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

function useComboboxSelection(
  valueProp: ComboboxProps['value'],
  options: ComboboxOption[],
  onChange: ComboboxProps['onChange']
) {
  const [value, setUncontrolledValue] = useComboboxValue(valueProp);
  const [lastSelected, setLastSelected] = useState<ComboboxOption>();

  const selectedOption = options.find((option) => option.value === value) ?? lastSelected;
  const selectedLabel = selectedOption?.value === value ? selectedOption.label : value;

  const commitValue = (nextValue: string) => {
    if (nextValue === value) {
      return;
    }
    const option = options.find((candidate) => candidate.value === nextValue);
    if (option !== undefined) {
      setLastSelected(option);
    }
    setUncontrolledValue(nextValue);
    onChange(nextValue);
  };
  return { value, selectedLabel, commitValue, setUncontrolledValue };
}

function useComboboxInputLabel(value: string, selectedLabel: string) {
  const [inputValue, setInputValue] = useState(selectedLabel);
  const [synced, setSynced] = useState({ value, label: selectedLabel });
  if (synced.value !== value || synced.label !== selectedLabel) {
    setSynced({ value, label: selectedLabel });
    if (synced.value !== value || inputValue === synced.label) {
      setInputValue(selectedLabel);
    }
  }

  return [inputValue, setInputValue] as const;
}

function useComboboxItems(options: ComboboxOption[], createText: string | undefined) {
  const { contains } = ComboboxPrimitive.useFilter();
  const items = ComboboxPrimitive.createItems(buildListGroups(options, createText), {
    getValue: getItemValue,
    getLabel: getItemLabel,
  });
  const filter = (item: ComboboxListItem, query: string) =>
    isCreateItem(item) || contains(item.label, query) || contains(item.value, query);
  return { items, filter };
}

function useDefaultOpenFocus(
  inputRef: React.RefObject<HTMLInputElement | null>,
  defaultOpen: boolean,
  preventAutoFocusOnOpen: boolean
) {
  useEffect(
    function focusInputOnDefaultOpen() {
      if (defaultOpen && !preventAutoFocusOnOpen) {
        inputRef.current?.focus();
      }
    },
    [defaultOpen, preventAutoFocusOnOpen, inputRef]
  );
}

function comboboxInputDecoration(
  {
    className,
    clearable,
    disabled,
    inputTestId,
    start,
  }: Pick<ComboboxProps, 'className' | 'clearable' | 'disabled' | 'inputTestId' | 'start'>,
  render: React.ReactElement
) {
  return (
    <Input
      render={render}
      appearance="flat"
      className="relative w-full"
      containerClassName={className}
      testId={inputTestId}
      type="text"
    >
      {start === null ? null : <InputStart>{start}</InputStart>}
      <InputEnd>
        {clearable === true && disabled !== true ? (
          <ComboboxPrimitive.Clear
            aria-label="Clear selection"
            className={cn(
              buttonVariants({ size: 'icon-xs', variant: 'ghost' }),
              'pointer-events-auto opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none'
            )}
            data-slot="combobox-clear"
          >
            <X size={15} />
          </ComboboxPrimitive.Clear>
        ) : null}
        <ChevronsUpDown className="opacity-50" size={15} />
      </InputEnd>
    </Input>
  );
}
