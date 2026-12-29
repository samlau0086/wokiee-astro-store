import { graphql } from './wordpress';
import definition from '../../wordpress/contact-form.json';

// 页面和接口共用本地字段定义，ID 与可导入的 Gravity Forms 表单保持一致。
export const contactFields = definition.forms[0].fields.map((field) => ({
  databaseId: field.id,
  type: field.type.toUpperCase(),
  label: field.label,
  isRequired: field.isRequired,
  maxLength: 'maxLength' in field ? field.maxLength : 254,
}));

interface BackendContactField {
  databaseId: number;
  type: string;
  visibility: string | null;
  label?: string;
  isRequired?: boolean;
  maxLength?: number;
}
interface BackendContactForm {
  databaseId: number;
  formFields: { nodes: BackendContactField[] };
}

// 仅提交时获取实际表单 ID 和字段约束，页面构建与打开均使用本地定义。
export async function getContactForm() {
  const data = await graphql<{ storefrontContactForm: BackendContactForm | null }>(`
    query ContactForm {
      storefrontContactForm {
        databaseId
        formFields(first: 100) { nodes {
          databaseId type visibility
          ... on TextField { label isRequired maxLength }
          ... on EmailField { label isRequired }
          ... on TextAreaField { label isRequired maxLength }
        } }
      }
    }`);
  const form = data.storefrontContactForm;
  if (!form) return null;
  const fields = form.formFields.nodes;
  if (fields.length !== contactFields.length || fields.some((field) => {
    const local = contactFields.find((item) => item.databaseId === field.databaseId);
    return !local || field.type !== local.type || field.visibility !== 'VISIBLE';
  })) {
    throw new Error('Contact form fields differ from the storefront configuration.');
  }
  return form;
}
