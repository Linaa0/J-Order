import pino from 'pino';
import { config } from '../config';

export const logger = pino({
  level: config.LOG_LEVEL,
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', '*.password', '*.passwordHash', '*.token'],
    censor: '[redacted]',
  },
  base: { service: 'jibu-gas-one-api' },
});
