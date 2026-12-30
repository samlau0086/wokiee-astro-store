import type { APIRoute } from 'astro';
import { submitEnquiry } from '../../lib/enquiry-handler';

export const POST: APIRoute = (context) => submitEnquiry(context, 'contact');
