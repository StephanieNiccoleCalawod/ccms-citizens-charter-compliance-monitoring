// DEF-10 E: the idempotent mail transport now lives in ccms-shared (Oversight's complaint emails use it too). This file keeps the old
// import path working for the acknowledgement job and its tests. See packages/ccms-shared/src/idempotent-mail.js for the documentation.
export {
  PROVIDER_DEDUPE_WINDOW_MS,
  SAFE_RETRY_WINDOW_MS,
  TransportError,
  idempotentMailConfig,
  createIdempotentMailTransport,
  getIdempotentMailTransport,
} from 'ccms-shared';
