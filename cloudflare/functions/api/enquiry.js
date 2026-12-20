// Cloudflare Pages Function: POST /api/enquiry
import { handleForm, validateEnquiry } from '../_lib/edge.js';
export const handleEnquiry = (request, env, opts = {}) => handleForm(request, env, { kind: 'enquiry', validate: validateEnquiry, action: env.TURNSTILE_ACTION_ENQUIRY || 'inspection_enquiry', ...opts });
export const onRequestPost = ({ request, env }) => handleEnquiry(request, env);
export const onRequest = ({ request, env }) => handleEnquiry(request, env);
