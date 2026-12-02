// The rule engine is shared with the browser, so it lives under public/shared
// and is served as-is. Re-exported here so Worker code imports from src/.
export * from '../public/shared/rules.js';
