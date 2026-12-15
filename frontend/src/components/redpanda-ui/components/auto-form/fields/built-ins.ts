import type { AutoFormFieldComponents } from '../core-types';
import { FieldTypeRegistry } from '../registry';
import { ToggleFieldComponent } from './boolean';
import {
  booleanFieldDefinition,
  bytesFieldDefinition,
  checkboxFieldDefinition,
  comboboxFieldDefinition,
  currencyFieldDefinition,
  dataProviderMultiselectFieldDefinition,
  dataProviderSelectFieldDefinition,
  dateFieldDefinition,
  durationFieldDefinition,
  emailFieldDefinition,
  fieldMaskFieldDefinition,
  int64FieldDefinition,
  jsonFieldDefinition,
  keyValueFieldDefinition,
  multiselectFieldDefinition,
  numberFieldDefinition,
  passwordFieldDefinition,
  radioFieldDefinition,
  secretSelectorFieldDefinition,
  selectFieldDefinition,
  sliderFieldDefinition,
  stringFieldDefinition,
  switchFieldDefinition,
  textareaFieldDefinition,
  timestampFieldDefinition,
  toggleGroupFieldDefinition,
  urlFieldDefinition,
} from './definitions';
import { MissingFieldComponent } from './fallback';

export const defaultRegistry = new FieldTypeRegistry()
  .register(dataProviderSelectFieldDefinition)
  .register(secretSelectorFieldDefinition)
  .register(passwordFieldDefinition)
  .register(emailFieldDefinition)
  .register(urlFieldDefinition)
  .register(currencyFieldDefinition)
  .register(textareaFieldDefinition)
  .register(stringFieldDefinition)

  .register(sliderFieldDefinition)
  .register(numberFieldDefinition)

  .register(int64FieldDefinition)

  .register(booleanFieldDefinition)
  .register(checkboxFieldDefinition)
  .register(switchFieldDefinition)

  .register(dateFieldDefinition)
  .register(timestampFieldDefinition)

  .register(toggleGroupFieldDefinition)
  .register(comboboxFieldDefinition)
  .register(radioFieldDefinition)
  .register(selectFieldDefinition)

  .register(dataProviderMultiselectFieldDefinition)
  .register(multiselectFieldDefinition)
  .register(keyValueFieldDefinition)

  .register(bytesFieldDefinition)
  .register(durationFieldDefinition)
  .register(fieldMaskFieldDefinition)
  .register(jsonFieldDefinition);

export const defaultFieldComponents = {
  string: stringFieldDefinition.component,
  textarea: textareaFieldDefinition.component,
  password: passwordFieldDefinition.component,
  secretSelector: secretSelectorFieldDefinition.component,
  email: emailFieldDefinition.component,
  url: urlFieldDefinition.component,
  currency: currencyFieldDefinition.component,
  number: numberFieldDefinition.component,
  slider: sliderFieldDefinition.component,
  int64: int64FieldDefinition.component,
  boolean: booleanFieldDefinition.component,
  checkbox: checkboxFieldDefinition.component,
  switch: switchFieldDefinition.component,
  toggle: ToggleFieldComponent,
  date: dateFieldDefinition.component,
  timestamp: timestampFieldDefinition.component,
  select: selectFieldDefinition.component,
  dataProviderSelect: dataProviderSelectFieldDefinition.component,
  radio: radioFieldDefinition.component,
  combobox: comboboxFieldDefinition.component,
  toggleGroup: toggleGroupFieldDefinition.component,
  multiselect: multiselectFieldDefinition.component,
  dataProviderMultiSelect: dataProviderMultiselectFieldDefinition.component,
  bytes: bytesFieldDefinition.component,
  duration: durationFieldDefinition.component,
  fieldMask: fieldMaskFieldDefinition.component,
  json: jsonFieldDefinition.component,
  keyValue: keyValueFieldDefinition.component,
  fallback: MissingFieldComponent,
} satisfies AutoFormFieldComponents;
