/**
 * The parts of @crm/core with no Node-only dependencies, safe to import from
 * client components (the main entry pulls in node:crypto for passwords).
 */
export * from './region.js';
export * from './people.js';
export * from './dates.js';
export * from './cadence.js';
export * from './mentions.js';
export * from './webauthn.js';
export * from './checkin.js';
export * from './capture.js';
export * from './csv.js';
export * from './contacts.js';
export * from './vcard.js';
export * from './day-guess.js';
export * from './unzip.js';
export * from './xlsx.js';
export * from './columns.js';
export * from './whatsapp.js';
export * from './paste.js';
export * from './duplicates.js';
export * from './notify.js';
export * from './insights.js';
export * from './transcript.js';
export * from './loops.js';
export * from './load.js';
export * from './cadence-fit.js';
export * from './act.js';
export * from './tidy.js';
export * from './meaning.js';
export * from './network/index.js';
export * from './intake.js';
export * from './email.js';
export * from './reply.js';
export * from './texts.js';
export * from './plan.js';
export * from './fields.js';
