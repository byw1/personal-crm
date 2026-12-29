/**
 * The product's name and everything derived from it, in one place.
 *
 * "Personal CRM" is a working name. To rename the app, change `name` (and
 * `slug` if the URL-safe form should follow) here and nothing else: the UI,
 * page titles, logs, backups and the Docker labels all read this object.
 * Shell scripts and CI read it through `scripts/brand.mjs`.
 *
 * Some things deliberately do NOT follow the name, because changing them would
 * break existing installs: the `CRM_` environment variable prefix, the
 * `crm_session` cookie and the `CRM-Signature` webhook header.
 */
export const BRAND = {
  /** Shown to people: page titles, headings, emails, the Mac menu bar. */
  name: 'Personal CRM',
  /** Lowercase, dashes: file names, backup names, the Docker image. */
  slug: 'personal-crm',
  /** One line, for the README, the manifest and the setup screen. */
  tagline: 'People and relationships, on your own server.',
  /** Source repository, for update checks and links. */
  repo: 'byw1/personal-crm',
  /** Container image published by .github/workflows/release-image.yml. */
  image: 'ghcr.io/byw1/personal-crm',
} as const;

export type Brand = typeof BRAND;

/** Stable identifiers that must not change with a rename. */
export const STABLE = {
  envPrefix: 'CRM_',
  sessionCookie: 'crm_session',
  /** Marks a browser that has signed in before; outlives signing out. */
  deviceCookie: 'crm_device',
  signatureHeader: 'CRM-Signature',
  /** Folder name for the data directory (database, backups). Moving it would orphan installs. */
  dataDirName: 'personal-crm',
  /** The database file inside the data directory. */
  databaseFile: 'crm.sqlite',
} as const;
export * from './design.js';
