/**
 * Empty stub module for browser bundles.
 *
 * Turbopack resolveAlias (browser condition) redirects Node.js-only packages
 * (pg, @Gezalink/database, @prisma/client) to this file when building for the
 * browser. The actual implementations are server-only and must never be bundled
 * into client chunks.
 */
const emptyModule = {};
export default emptyModule;
