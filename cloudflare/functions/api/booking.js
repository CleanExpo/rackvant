// Cloudflare Pages Function: POST /api/booking (provisional booking; office confirms against the live calendar)
import { handleForm, validateBooking } from '../_lib/edge.js';
export const handleBooking = (request, env, opts = {}) => handleForm(request, env, { kind: 'booking', validate: validateBooking, action: env.TURNSTILE_ACTION_BOOKING || 'inspection_booking', ...opts });
export const onRequestPost = ({ request, env }) => handleBooking(request, env);
export const onRequest = ({ request, env }) => handleBooking(request, env);
