import * as options from '../dist/project-options.js';
import seed from './seed.json' with {type:'json'};
import {createProjectHandler} from './project.js';
import {configuredEditorKey, storageConfigured} from './vercel-config.js';
import {isEditor} from './vercel-editor.js';
import {vercelStore} from './vercel-store.js';

const project = createProjectHandler({seed, options});
const store = vercelStore(seed, storageConfigured);

export async function handleProjectRequest(request) {
  const canEdit = isEditor(request, configuredEditorKey);
  const response = await project.fetch(request, {
    PROJECT_STORE:store,
    PROJECT_ACCESS:{canEdit, signedIn:canEdit}
  });
  response.headers.set('X-Warehouse-Editor-Sign-In', configuredEditorKey ? '/api/editor' : 'disabled');
  return response;
}
