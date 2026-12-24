import { AsyncLocalStorage } from "node:async_hooks";

const context = new AsyncLocalStorage();
const jsonFields = new Set(["payload", "places", "requirements"]);
const binaryFields = new Set(["bytes", "photo"]);
const timestamp = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function withDatabase(storage, task) {
  return context.run(storage, task);
}

function sqliteStatement(statement) {
  // The Node host keeps PostgreSQL. Translate the small set of dialect-specific
  // expressions shared by both hosts here.
  return statement
    .replace(/now\(\)\s*-\s*interval '24 hours'/gi, "strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')")
    .replace(/now\(\)\s*-\s*interval '7 days'/gi, "strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')")
    .replace(/\bnow\(\)/gi, timestamp)
    .replace(/::(?:jsonb|text)\b/gi, "")
    .replace(/\s+for update\s*$/i, "")
    .replace(/\$(\d+)/g, "?$1");
}

function queryDatabase(storage, statement, args = []) {
  // The DO storage transaction serializes mutations and rolls them back together.
  if (/^lock table \w+ in share row exclusive mode$/i.test(statement.trim())) return [];
  let query = sqliteStatement(statement);
  let bindings = args;
  if (/^select 1 from properties where payload->'photos' @>/i.test(statement.trim())) {
    query = `select 1 from properties, json_each(properties.payload, '$.photos') as image
      where image.value ->> '$.src' in (?1, ?2)
      union all
      select 1 from properties, json_each(properties.payload, '$.blueprints') as image
      where image.value ->> '$.src' in (?1, ?2) limit 1`;
    bindings = args.map(value => JSON.parse(value)[0].src);
  }
  if (/^insert into nearby_route_rate/i.test(statement.trim())) {
    query = `insert into nearby_route_rate (singleton,available_at) values (1, unixepoch('subsec') * 1000 + 1100)
      on conflict (singleton) do update
      set available_at = max(nearby_route_rate.available_at, unixepoch('subsec') * 1000) + 1100
      where nearby_route_rate.available_at <= unixepoch('subsec') * 1000 + 4000
      returning cast(max(0, available_at - 1100 - unixepoch('subsec') * 1000) as integer) as wait_ms`;
  }
  return storage.sql.exec(query, ...bindings.map(value => {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (typeof value === "boolean") return Number(value);
    return value ?? null;
  })).toArray().map(row => {
    for (const [key, value] of Object.entries(row)) {
      if (jsonFields.has(key) && typeof value === "string") row[key] = JSON.parse(value);
      if (binaryFields.has(key) && value instanceof ArrayBuffer) row[key] = Buffer.from(value);
    }
    return row;
  });
}

export async function sql(statement, args) {
  return queryDatabase(context.getStore(), statement, args);
}

export async function transaction(task) {
  const storage = context.getStore();
  return storage.transaction(() => task((statement, args) => queryDatabase(storage, statement, args)));
}
