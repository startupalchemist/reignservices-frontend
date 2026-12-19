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
