export const storageConfigured = Boolean(process.env.BLOB_READ_WRITE_TOKEN ||
  (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN));
const editorKey = process.env.PILOT_EDITOR_KEY;
export const configuredEditorKey = storageConfigured && editorKey?.length >= 32 && editorKey.length <= 256 ? editorKey : null;
