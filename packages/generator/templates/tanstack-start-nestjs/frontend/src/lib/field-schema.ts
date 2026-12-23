import { z, type ZodTypeAny } from 'zod';
import type { FieldMetadata } from '@/hooks/use-entities';
import { t } from '@/lib/translate';

const REFERENCE_TYPE = {
  STRING: 10,
  INTEGER: 11,
  AMOUNT: 12,
  ID: 13,
  TEXT: 14,
  DATE: 15,
  DATETIME: 16,
  LIST: 17,
  TABLE: 18,
  TABLE_DIRECT: 19,
  YES_NO: 20,
  URL: 24,
  EMAIL: 30,
  PHONE: 31,
  PASSWORD: 29,
} as const;

function buildFieldValidator(field: FieldMetadata, mode: 'create' | 'edit'): ZodTypeAny {
  const label = field.name;
  let schema: ZodTypeAny;

  switch (field.sys_reference_id) {
    case REFERENCE_TYPE.YES_NO:
      schema = z.boolean().or(z.literal('')).or(z.null());
      break;

    case REFERENCE_TYPE.INTEGER:
      schema = z.coerce.number({ invalid_type_error: t('fieldSchema.mustNumber', { label }) })
        .int({ message: t('fieldSchema.mustWholeNumber', { label }) })
        .or(z.literal(''))
        .or(z.null());
      break;

    case REFERENCE_TYPE.AMOUNT:
      schema = z.coerce.number({ invalid_type_error: t('fieldSchema.mustNumber', { label }) })
        .or(z.literal(''))
        .or(z.null());
      break;

    case REFERENCE_TYPE.EMAIL: {
      let s = z.string().email({ message: t('fieldSchema.mustValidEmail', { label }) });
      if (field.field_length) s = s.max(field.field_length, { message: t('fieldSchema.maxChars', { label, fieldLength: field.field_length }) });
      schema = s.or(z.literal(''));
      break;
    }

    case REFERENCE_TYPE.URL: {
      let s = z.string().url({ message: t('fieldSchema.mustValidUrl', { label }) });
      if (field.field_length) s = s.max(field.field_length, { message: t('fieldSchema.maxChars', { label, fieldLength: field.field_length }) });
      schema = s.or(z.literal(''));
      break;
    }

    case REFERENCE_TYPE.PHONE: {
      let s = z.string().regex(/^[+\d\s\-().]*$/, { message: t('fieldSchema.mustValidPhoneNumber', { label }) });
      if (field.field_length) s = s.max(field.field_length, { message: t('fieldSchema.maxChars', { label, fieldLength: field.field_length }) });
      schema = s.or(z.literal(''));
      break;
    }

    case REFERENCE_TYPE.DATE:
    case REFERENCE_TYPE.DATETIME:
      schema = z.string().or(z.literal('')).or(z.null());
      break;

    case REFERENCE_TYPE.PASSWORD: {
      let s = z.string().min(6, { message: t('fieldSchema.mustLeast6Characters', { label }) });
      if (field.field_length) s = s.max(field.field_length, { message: t('fieldSchema.maxChars', { label, fieldLength: field.field_length }) });
      schema = s.or(z.literal(''));
      break;
    }

    default: {
      let s = z.string();
      if (field.field_length) s = s.max(field.field_length, { message: t('fieldSchema.maxChars', { label, fieldLength: field.field_length }) });
      schema = s.or(z.literal('')).or(z.null()).or(z.number());
      break;
    }
  }

  if (field.is_mandatory && !(field.is_read_only && mode === 'edit')) {
    schema = schema.refine(
      (val) => val !== undefined && val !== null && val !== '',
      { message: t('fieldSchema.isRequired', { label }) }
    );
  } else {
    schema = schema.optional();
  }

  return schema;
}

export function buildFormSchema(
  fields: FieldMetadata[],
  mode: 'create' | 'edit' = 'create'
): z.ZodObject<Record<string, ZodTypeAny>> {
  const shape: Record<string, ZodTypeAny> = {};

  for (const field of fields) {
    if (!field.is_displayed) continue;
    shape[field.column_name] = buildFieldValidator(field, mode);
  }

  return z.object(shape).passthrough();
}

export function validateFormData(
  fields: FieldMetadata[],
  data: Record<string, unknown>,
  mode: 'create' | 'edit' = 'create'
): { success: boolean; errors: Record<string, string> } {
  const schema = buildFormSchema(fields, mode);
  const result = schema.safeParse(data);

  if (result.success) {
    return { success: true, errors: {} };
  }

  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path[0];
    if (path && typeof path === 'string') {
      errors[path] = issue.message;
    }
  }
  return { success: false, errors };
}

export function getFieldTypeLabel(sysReferenceId: number): string {
  switch (sysReferenceId) {
    case REFERENCE_TYPE.STRING: return t('common.text');
    case REFERENCE_TYPE.INTEGER: return t('common.integer');
    case REFERENCE_TYPE.AMOUNT: return t('common.amount');
    case REFERENCE_TYPE.ID: return 'ID';
    case REFERENCE_TYPE.TEXT: return t('fieldSchema.longText');
    case REFERENCE_TYPE.DATE: return t('common.date');
    case REFERENCE_TYPE.DATETIME: return t('fieldSchema.dateTime');
    case REFERENCE_TYPE.LIST: return t('common.list');
    case REFERENCE_TYPE.TABLE: return t('fieldSchema.lookup');
    case REFERENCE_TYPE.TABLE_DIRECT: return t('fieldSchema.directLookup');
    case REFERENCE_TYPE.YES_NO: return t('fieldSchema.yesNo');
    case REFERENCE_TYPE.URL: return 'URL';
    case REFERENCE_TYPE.EMAIL: return t('common.email');
    case REFERENCE_TYPE.PHONE: return t('common.phone');
    case REFERENCE_TYPE.PASSWORD: return t('common.password');
    default: return sysReferenceId >= 1000 ? t('fieldSchema.dropdown') : t('common.text');
  }
}

export function getFieldTypeColor(sysReferenceId: number): string {
  switch (sysReferenceId) {
    case REFERENCE_TYPE.STRING: return 'bg-blue-100 text-blue-700';
    case REFERENCE_TYPE.INTEGER: return 'bg-violet-100 text-violet-700';
    case REFERENCE_TYPE.AMOUNT: return 'bg-emerald-100 text-emerald-700';
    case REFERENCE_TYPE.TEXT: return 'bg-sky-100 text-sky-700';
    case REFERENCE_TYPE.DATE: return 'bg-amber-100 text-amber-700';
    case REFERENCE_TYPE.DATETIME: return 'bg-orange-100 text-orange-700';
    case REFERENCE_TYPE.YES_NO: return 'bg-teal-100 text-teal-700';
    case REFERENCE_TYPE.URL: return 'bg-indigo-100 text-indigo-700';
    case REFERENCE_TYPE.EMAIL: return 'bg-pink-100 text-pink-700';
    case REFERENCE_TYPE.PHONE: return 'bg-cyan-100 text-cyan-700';
    case REFERENCE_TYPE.PASSWORD: return 'bg-red-100 text-red-700';
    case REFERENCE_TYPE.TABLE:
    case REFERENCE_TYPE.TABLE_DIRECT: return 'bg-purple-100 text-purple-700';
    default: return sysReferenceId >= 1000 ? 'bg-fuchsia-100 text-fuchsia-700' : 'bg-muted text-foreground/80';
  }
}
