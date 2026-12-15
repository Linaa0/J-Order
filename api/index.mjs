// Vercel serverless function: every /api and /uploads request is rewritten here
// (see vercel.json). The Express app is pre-built into server/dist by `npm run build`.
export { default } from '../server/dist/vercel.js';

export const config = { maxDuration: 30 };
