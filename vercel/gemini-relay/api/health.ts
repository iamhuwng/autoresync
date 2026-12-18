import { createVercelRelayHandler } from '../lib/relay.js';

const handler = createVercelRelayHandler();

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
export const HEAD = handler;
