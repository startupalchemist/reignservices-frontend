import {pool} from "./db";
import {compileContext,type ContextRecord,type ContextScope} from "./context-compiler";

// Current heads are transactional with CMS writes. Never rank history, drafts,
// expired availability or a scope not authorized by the route.
export async function loadContextLibrary(scope:ContextScope,question:string) {
  const rows=await pool.query(`SELECT v.id::text AS "versionId",v.logical_id AS "logicalId",v.scope,v.kind,
      v.source_locator AS locator,v.tags,v.content,v.content_hash AS hash,v.status,
      v.observed_at AS "observedAt",v.valid_from AS "validFrom",v.valid_until AS "validUntil"
    FROM reign_context_heads h JOIN reign_context_versions v ON v.id=h.version_id
    WHERE v.status='approved' AND ($1='staff' OR v.scope='public')
      AND (v.valid_from IS NULL OR v.valid_from<=clock_timestamp())
      AND (v.valid_until IS NULL OR v.valid_until>clock_timestamp())
    ORDER BY v.logical_id`,[scope]);
  const date=(v:unknown)=>v instanceof Date?v.toISOString():v==null?null:String(v);
  const records:ContextRecord[]=rows.rows.map(r=>({...r,observedAt:date(r.observedAt)!,validFrom:date(r.validFrom),validUntil:date(r.validUntil)}));
  return compileContext(records,question,scope);
}
export async function libraryInventory() {
  const r=await pool.query(`SELECT v.kind,v.scope,CASE WHEN v.valid_until<=clock_timestamp() AND v.status=\u0027approved\u0027 THEN \u0027expired\u0027 ELSE v.status END AS status,count(*)::int AS count,
    max(v.observed_at) AS "lastObservedAt"
    FROM reign_context_heads h JOIN reign_context_versions v ON v.id=h.version_id
    GROUP BY v.kind,v.scope,3 ORDER BY v.kind,v.scope,3`);
  return r.rows;
}

export async function librarySourcePage(page:number) {
  const pageSize=25,offset=(page-1)*pageSize;
  const r=await pool.query(`SELECT v.id::text AS "versionId",v.logical_id AS "logicalId",v.scope,v.kind,
    v.source_table AS "sourceTable",v.source_key AS "sourceKey",v.source_locator AS locator,v.tags,
    v.content_hash AS hash,CASE WHEN v.status='approved' AND v.valid_until<=clock_timestamp() THEN 'expired' ELSE v.status END AS status,
    v.observed_at AS "observedAt",v.valid_from AS "validFrom",v.valid_until AS "validUntil",
    v.source_updated_at AS "sourceUpdatedAt",v.actor_id AS "actorId",v.actor_role AS "actorRole",
    v.previous_version_id::text AS "previousVersionId"
    FROM reign_context_heads h JOIN reign_context_versions v ON v.id=h.version_id
    ORDER BY v.observed_at DESC,v.id DESC LIMIT $1 OFFSET $2`,[pageSize,offset]);
  const n=await pool.query("SELECT count(*)::int AS count FROM reign_context_heads");
  return {records:r.rows,page,pageSize,total:n.rows[0].count};
}
