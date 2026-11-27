import {configuredEditorKey} from '../server/vercel-config.js';
import {signIn} from '../server/vercel-editor.js';

export default {
  fetch:request => signIn(request, configuredEditorKey)
};
