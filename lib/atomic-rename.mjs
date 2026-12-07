// The shared retry lives in atomic-rename.cjs so the Electron main process can require it too.
export { renameWithRetry, renameRetryDelay, RENAME_RETRY_BUDGET_MS, RENAME_RETRY_MAX_DELAY_MS } from './atomic-rename.cjs';
