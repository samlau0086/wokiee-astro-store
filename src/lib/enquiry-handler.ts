import type { APIContext } from 'astro';
import { getEnquiryFields, getContactForm, type EnquiryKind } from './contact';
import { graphql } from './wordpress';
import { blogText } from './blog';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });

export async function submitEnquiry({ request, url }: APIContext, kind: EnquiryKind) {
  const contactFields = getEnquiryFields(kind);
  if (request.headers.get('origin') !== url.origin) return reply({ message: 'Invalid request origin.' }, 403);
  if (Number(request.headers.get('content-length')) > 40000) return reply({ message: 'Your message is too long.' }, 413);
  let input;
  try { input = await request.json(); }
  catch { return reply({ message: 'Invalid request.' }, 400); }
  if (!input || typeof input !== 'object' || !input.fields || typeof input.fields !== 'object' || Array.isArray(input.fields)) {
    return reply({ message: 'Please check your details.' }, 400);
  }
  if (typeof input.website !== 'string' || input.website) return reply({ message: 'Could not send your message.' }, 400);
  try {
    const errors: { id: number; message: string }[] = [];
    const fieldValues = contactFields.map((field) => {
      const raw = input.fields[String(field.databaseId)];
      if (field.condition && input.fields[field.condition.fieldId] !== field.condition.value) {
        return { id: field.databaseId, value: '' };
      }
      const value = typeof raw === 'string' ? raw.trim() : '';
      const limit = field.maxLength || (field.type === 'TEXTAREA' ? 5000 : field.type === 'EMAIL' ? 254 : 200);
      if ((raw !== undefined && typeof raw !== 'string') || (field.isRequired && !value) || value.length > limit ||
        (field.type === 'EMAIL' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) ||
        (field.type === 'SELECT' && !field.choices.some((choice) => choice.value === value))) {
        errors.push({ id: field.databaseId, message: `Please check ${blogText(field.label || 'this field')}.` });
      }
      return field.type === 'EMAIL' ? { id: field.databaseId, emailValues: { value } } : { id: field.databaseId, value };
    });
    if (errors.length) return reply({ message: 'Please check the highlighted fields.', errors }, 400);
    const form = await getContactForm(kind);
    if (!form) return reply({ message: 'The contact form is temporarily unavailable.' }, 503);
    const result = await graphql<{
      submitGfForm: { errors: { id: number; message: string }[] | null; confirmation: { message?: string; type: string } | null };
    }>(`mutation ContactMessage($input: SubmitGfFormInput!) {
      submitGfForm(input: $input) { errors { id message } confirmation { type message } }
    }`, { input: { id: String(form.databaseId), fieldValues } });
    if (result.submitGfForm.errors?.length) {
      return reply({ message: 'Please check the highlighted fields.', errors: result.submitGfForm.errors.map((error) => ({
        id: error.id, message: blogText(error.message),
      })) }, 400);
    }
    if (!result.submitGfForm.confirmation) throw new Error('Gravity Forms returned no confirmation.');
    return reply({ success: true, message: blogText(result.submitGfForm.confirmation.message || '') ||
      'Thank you! Your message has been received.' });
  } catch (error) {
    console.error(`${kind} submission failed`, error);
    return reply({ message: 'Could not confirm your message was sent. Please try again shortly.' }, 502);
  }
}
