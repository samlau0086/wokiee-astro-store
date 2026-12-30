import { graphql } from './wordpress';
import definition from '../../wordpress/contact-form.json';
import returnDefinition from '../../wordpress/return-form.json';

export type EnquiryKind = 'contact' | 'return';
export const enquiryDefinitions = { contact: definition, return: returnDefinition };
export function getEnquiryFields(kind: EnquiryKind = 'contact') {
  return enquiryDefinitions[kind].forms[0].fields.map((field) => ({
    databaseId: field.id,
    type: field.type.toUpperCase(),
    label: field.label,
    isRequired: field.isRequired,
    maxLength: 'maxLength' in field ? field.maxLength : 254,
    choices: 'choices' in field ? field.choices : [],
    condition: 'conditionalLogic' in field ? field.conditionalLogic.rules[0] : undefined,
  }));
}

// 页面和接口共用本地字段定义，ID 与可导入的 Gravity Forms 表单保持一致。
export const contactFields = getEnquiryFields();

interface BackendContactField {
  databaseId: number;
  type: string;
  visibility: string | null;
  label?: string;
  isRequired?: boolean;
  maxLength?: number;
  choices?: { value: string; text: string }[];
}
interface BackendContactForm {
  databaseId: number;
  formFields: { nodes: BackendContactField[] };
}

// 仅提交时获取实际表单 ID 和字段约束，页面构建与打开均使用本地定义。
export async function getContactForm(kind: EnquiryKind = 'contact') {
  const queryField = kind === 'return' ? 'storefrontReturnForm' : 'storefrontContactForm';
  const contactFields = getEnquiryFields(kind);
  const data = await graphql<{ storefrontContactForm: BackendContactForm | null }>(`
    query ContactForm {
      storefrontContactForm: ${queryField} {
        databaseId
        formFields(first: 100) { nodes {
          databaseId type visibility
          ... on TextField { label isRequired maxLength }
          ... on EmailField { label isRequired }
          ... on TextAreaField { label isRequired maxLength }
          ... on SelectField { label isRequired choices { text value } }
        } }
      }
    }`);
  const form = data.storefrontContactForm;
  if (!form) return null;
  const fields = form.formFields.nodes;
  if (fields.length !== contactFields.length || fields.some((field) => {
    const local = contactFields.find((item) => item.databaseId === field.databaseId);
    return !local || field.type !== local.type || field.visibility !== 'VISIBLE'
      || !!field.isRequired !== local.isRequired
      || (['TEXT', 'TEXTAREA'].includes(local.type) && Number(field.maxLength || 0) !== local.maxLength)
      || (local.type === 'SELECT' && JSON.stringify(field.choices) !== JSON.stringify(local.choices));
  })) {
    throw new Error('Contact form fields differ from the storefront configuration.');
  }
  return form;
}
