// Feldtyp-Registry: type (aus settings-schema.yaml) -> Komponente.
// Neuer Feldtyp = hier registrieren + in shared/src/compat.ts KNOWN_FIELD_TYPES ergänzen. Unbekannte Typen -> RawField.
import type { ComponentType } from 'react';
import type { FieldProps } from './common';
import {
  DropdownField, MultiSelectField, NumberField, RawField, ScheduleField, TextField, TimeRangeField, ToggleField,
} from './fields/basic';
import { ConditionBuilderField, EntityPickerField, OrderedListField } from './fields/complex';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const registry = new Map<string, ComponentType<FieldProps<any>>>([
  ['toggle', ToggleField],
  ['dropdown', DropdownField],
  ['multi-select', MultiSelectField],
  ['number', NumberField],
  ['text', TextField],
  ['textarea', TextField],
  ['time-range', TimeRangeField],
  ['schedule', ScheduleField],
  ['ordered-list', OrderedListField],
  ['troop-picker', EntityPickerField],
  ['card-picker', EntityPickerField],
  ['entity-picker', EntityPickerField],
  ['condition-builder', ConditionBuilderField],
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerFieldType(type: string, c: ComponentType<FieldProps<any>>) { registry.set(type, c); }
export const fieldTypes = () => [...registry.keys()];

export function FieldInput(p: FieldProps) {
  const C = registry.get(p.field.type) ?? RawField;
  return <C {...p} />;
}

/** Felder, die viel Platz brauchen, bekommen die volle Breite unter dem Label. */
export const WIDE = new Set(['ordered-list', 'troop-picker', 'card-picker', 'entity-picker', 'condition-builder', 'multi-select', 'schedule', 'textarea']);
