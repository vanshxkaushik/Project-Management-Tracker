import {BlobPreconditionFailedError, get, put} from '@vercel/blob';

const pathname = 'warehouse-pilot/project.json';
const access = 'private';

export function vercelStore(seed, configured) {
  async function readSnapshot() {
    const result = configured ? await get(pathname, {access, useCache:false}) : null;
    if (!result) return {revision:1, state:seed, changes:[]};
    const snapshot = await new Response(result.stream).json();
    return {...snapshot, etag:result.blob.etag};
  }

  return {
    async read() {
      const {revision, state} = await readSnapshot();
      return {revision, state};
    },

    async save(revision, state) {
      const previous = await readSnapshot();
      if (!configured || previous.revision !== revision) return false;
      const nextRevision = revision + 1;
      const changes = previous.changes.slice();
      const oldTasks = new Map(previous.state.tasks.map(task => [task.id, task.status]));
      const savedAt = new Date().toISOString();
      for (const {id, status} of state.tasks) {
        const oldStatus = oldTasks.get(id);
        if (oldStatus !== undefined && oldStatus !== status) {
          changes.push({task:id, revision:nextRevision, old_status:oldStatus, new_status:status, saved_at:savedAt});
        }
      }
      // Store the project and its history in the same conditional write.
      const snapshot = JSON.stringify({revision:nextRevision, state, changes});
      const writeCondition = previous.etag
        ? {allowOverwrite:true, ifMatch:previous.etag}
        : {allowOverwrite:false};
      try {
        await put(pathname, snapshot, {access, addRandomSuffix:false, contentType:'application/json', ...writeCondition});
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        // Creating the first snapshot can race with another first save.
        if (!previous.etag && (await readSnapshot()).etag) return false;
        throw error;
      }
    },

    async history(id, before, limit) {
      const {changes} = await readSnapshot();
      return changes.toReversed()
        .filter(change => change.task === id && change.revision < before)
        .slice(0, limit)
        .map(({task, ...change}) => change);
    }
  };
}
