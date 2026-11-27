import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const migrations = new URL('../drizzle/', import.meta.url);

function transaction(sqlite, execute) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const result = execute();
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

export function openLocalDatabase(location = ':memory:') {
  const {entries} = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));
  const sqlite = new DatabaseSync(location, {timeout:5000});
  try {
    transaction(sqlite, () => {
      sqlite.exec('CREATE TABLE IF NOT EXISTS _local_migrations (tag TEXT PRIMARY KEY)');
      const applied = sqlite.prepare('SELECT tag FROM _local_migrations WHERE tag = ?');
      const record = sqlite.prepare('INSERT INTO _local_migrations (tag) VALUES (?)');
      for (const {tag} of entries) {
        if (applied.get(tag)) continue;
        sqlite.exec(readFileSync(new URL(`${tag}.sql`, migrations), 'utf8'));
        record.run(tag);
      }
    });
    return sqlite;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

// Adapt local SQLite results to the D1 methods used by the Worker.
export function localD1(sqlite) {
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      function query(args) {
        return {
          first:() => statement.get(...args) ?? null,
          run:() => ({meta:{changes:Number(statement.run(...args).changes)}}),
          all:() => ({results:statement.all(...args)})
        };
      }
      return {...query([]), bind:(...args) => query(args)};
    },
    batch(statements) {
      return transaction(sqlite, () => statements.map(statement => statement.run()));
    }
  };
}
