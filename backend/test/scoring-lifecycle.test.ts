import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "../src/app";
import { createScoringJobRepository } from "../src/repositories/scoring-job-repository";
import { createScoringAttemptRepository } from "../src/repositories/scoring-attempt-repository";
import { createTripUploadRepository } from "../src/repositories/trip-upload-repository";
import type { TripRepository } from "../src/repositories/trip-repository";
import type { ScoringRepository } from "../src/repositories/scoring-repository";
import { createScoringService, ScoringError } from "../src/scoring/scoring-service";
import { createScoringQueryService } from "../src/scoring/score-query-service";
import { createRuleBasedScoringAdapter, GPS_DRIVING_RULE_VERSION } from "../src/scoring/rule-based-scoring-adapter";
import { createTomTomSpeedLimitProvider } from "../src/scoring/tomtom-speed-limit-provider";
import { automaticScoringEnabled, createScoringWorker } from "../src/scoring/scoring-worker";
import { ScoringProviderError } from "../src/scoring/scoring-provider-error";
import type { RuleBasedScore } from "../src/types/rule-based-score";
import type { DrivingScore, ScoringAdapter } from "../src/types/scoring";

const driver = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const start = "2026-11-22T10:00:00.000Z", end = "2026-11-22T10:01:00.000Z";
const db = new PGlite();
const signatures: Record<string, string[]> = {
  save_trip_idempotent: ["p_driver_id","p_client_trip_id","p_start_time","p_end_time","p_readings","p_motion_readings"],
  create_trip_upload: ["p_driver_id","p_input"], get_trip_upload: ["p_driver_id","p_upload_id"],
  put_trip_upload_chunk: ["p_driver_id","p_upload_id","p_sequence","p_chunk"],
  finalize_trip_upload: ["p_driver_id","p_upload_id","p_manifest"],
  claim_scoring_job: ["p_lease_id"], finish_scoring_job: ["p_trip_id","p_lease_id","p_failure_code"],
  request_scoring_job: ["p_driver_id","p_trip_id","p_action"],
  claim_trip_scoring: ["p_driver_id","p_trip_id","p_attempt_id"],
  fail_trip_scoring: ["p_driver_id","p_trip_id","p_attempt_id","p_failure_code"],
  complete_trip_scoring: ["p_driver_id","p_trip_id","p_attempt_id","p_value","p_source","p_scored_at"],
  complete_rule_based_assessment: ["p_driver_id","p_trip_id","p_attempt_id","p_value","p_scored_at","p_details"],
};
const client = { async rpc(name: string, args: Record<string, unknown>) {
  const keys = signatures[name]; if (!keys) throw new Error("Unexpected RPC");
  try {
    const result = await db.query<{result: any}>(`SELECT public.${name}(${keys.map((_,i) => "$"+(i+1)).join(",")}) AS result`,
      keys.map(key => args[key] !== null && typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]));
    return {data:result.rows[0].result,error:null};
  } catch (error) { return {data:null,error:{message:String(error)}}; }
} } as unknown as SupabaseClient;
const jobs = createScoringJobRepository(client), attempts = createScoringAttemptRepository(client);
const trips: TripRepository = {
  async findCompleted(owner,id) {
    const rows = await db.query<any>("SELECT * FROM public.trips WHERE driver_id=$1 AND trip_id=$2 AND end_time IS NOT NULL",[owner,id]);
    return {data:rows.rows[0] ?? null,error:null};
  },
  async listCompleted() { return {data:[],error:null}; },
  async save(owner,trip) { return client.rpc("save_trip_idempotent",{p_driver_id:owner,p_client_trip_id:trip.client_trip_id,
    p_start_time:trip.start_time,p_end_time:trip.end_time,p_readings:trip.readings,p_motion_readings:trip.motion_readings}); },
};
const repository: ScoringRepository = {
  async findInput(owner,id) {
    const result = await trips.findCompleted(owner,id);
    if (!result.data) return {data:null,error:null};
    const data = result.data;
    const gps = await db.query<any>("SELECT * FROM public.location_readings WHERE trip_id=$1 ORDER BY recorded_at",[id]);
    const motion = await db.query<any>("SELECT * FROM public.motion_readings WHERE trip_id=$1 ORDER BY recorded_at",[id]);
    const normalize = (rows: any[]) => rows.map(row => ({...row,recorded_at:new Date(row.recorded_at).toISOString()}));
    return {data:{trip_id:id,start_time:new Date(data.start_time).toISOString(),end_time:new Date(data.end_time).toISOString(),
      readings:normalize(gps.rows),motion_readings:normalize(motion.rows)},error:null};
  },
  async findScore(owner,id) {
    const result = await db.query<any>("SELECT s.* FROM public.driving_scores s JOIN public.trips t USING(trip_id) WHERE t.driver_id=$1 AND t.trip_id=$2",[owner,id]);
    const row = result.rows[0];
    return {data:row ? {...row,value:row.value===null?null:Number(row.value),scored_at:new Date(row.scored_at).toISOString()} as DrivingScore:null,error:null};
  },
  async saveScore() { throw new Error("Use attempt completion"); },
};
const realAdapter = createRuleBasedScoringAdapter(createTomTomSpeedLimitProvider());
const service = createScoringService(repository,realAdapter,attempts,"rules-v1-proposed");
const query = createScoringQueryService(trips,repository);
const app = createApp({tripApiEnabled:true,tripRepository:trips,tripUploadRepository:createTripUploadRepository(client),
  scoringService:service,scoringQueryService:query,scoringJobRepository:jobs,
  authenticate(req,res,next) {
    const token = req.get("authorization");
    if (token!==`Bearer ${driver}` && token!==`Bearer ${other}`) {res.sendStatus(401);return;}
    res.locals.userId=token.slice(7);next();
  }});
let server: ReturnType<typeof app.listen>, url: string, backfilled = false;
before(async () => {
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);");
  const directory = new URL("../sql/",import.meta.url);
  for (const file of readdirSync(directory).filter(file=>file.endsWith(".sql")).sort()) {
    if (file.startsWith("012")) {
      await db.query("INSERT INTO auth.users VALUES($1),($2)",[driver,other]);
      await db.query("INSERT INTO public.drivers VALUES($1,'A'),($2,'B')",[driver,other]);
      await db.query("INSERT INTO public.trips(driver_id,start_time,end_time) VALUES($1,$2,$3)",[driver,start,end]);
    }
    await db.exec(readFileSync(new URL(file,directory),"utf8"));
  }
  backfilled = (await db.query<any>("SELECT COUNT(*)::int n FROM public.scoring_jobs")).rows[0].n===1;
  await new Promise<void>(resolve => {server=app.listen(0,"127.0.0.1",resolve);});
  url=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => {await db.exec("DELETE FROM public.trip_uploads; DELETE FROM public.trips;");});
after(async () => {if(server) await new Promise<void>(resolve=>server.close(()=>resolve()));await db.close();});
async function row(id: string) {
  return (await db.query<any>("SELECT t.scoring_status,t.scoring_attempt_id,t.scoring_failure_code,j.* FROM public.trips t LEFT JOIN public.scoring_jobs j USING(trip_id) WHERE t.trip_id=$1",[id])).rows[0];
}
async function save(owner=driver) {
  const id=randomUUID();
  await db.query("INSERT INTO public.trips(trip_id,driver_id,start_time,end_time) VALUES($1,$2,$3,$4)",[id,owner,start,end]);
  return id;
}
const request = (path: string,method="GET",body?: unknown,owner=driver) => fetch(url+path,{method,
  headers:{Authorization:`Bearer ${owner}`,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
const worker = (adapter: ScoringAdapter=realAdapter) => createScoringWorker(jobs,createScoringService(repository,adapter,attempts,"rules-v1-proposed"));
async function expire(id: string) {
  await db.query("UPDATE public.scoring_jobs SET available_at=now()-INTERVAL '1 minute',lease_until=CASE WHEN state='leased' THEN now()-INTERVAL '1 minute' ELSE NULL END WHERE trip_id=$1",[id]);
  await db.query("UPDATE public.trips SET scoring_started_at=now()-INTERVAL '3 minutes' WHERE trip_id=$1 AND scoring_status='processing'",[id]);
}

test("migration backfills complete trips and never queues an unfinished recording",async()=>{
  assert.ok(backfilled);
  const id=randomUUID();await db.query("INSERT INTO public.trips(trip_id,driver_id,start_time) VALUES($1,$2,$3)",[id,driver,start]);
  assert.equal((await row(id)).state,null);
  await db.query("UPDATE public.trips SET end_time=$2 WHERE trip_id=$1",[id,end]);
  assert.equal((await row(id)).state,"queued");
});

test("online save and duplicate responses produce one durable job without waiting for scoring",async()=>{
  const body={client_trip_id:randomUUID(),start_time:start,end_time:end,readings:[],motion_readings:[]};
  const first=await request("/trips","POST",body);assert.equal(first.status,201);
  const id=(await first.json() as any).trip_id;
  assert.equal((await (await request("/trips","POST",body)).json() as any).trip_id,id);
  assert.equal((await row(id)).attempts,0);
  assert.equal((await request(`/trips/${id}/score`,"POST")).status,202);
  assert.equal((await row(id)).attempts,0,"POST cannot bypass worker queue");
  assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.scoring_jobs")).rows[0].n,1);
  assert.equal(await worker().runOnce(),true);
  const assessment=await (await request(`/trips/${id}/score`)).json() as any;
  assert.equal(assessment.scoring_status,"insufficient_data");assert.equal(assessment.score,null);
  assert.equal((await row(id)).state,"done");
  assert.equal(await worker().runOnce(),false);
  assert.deepEqual(await (await request(`/trips/${id}/score`,"POST")).json(),assessment);
});

test("a queued GPS trip saves and returns the current score with partial posted-limit coverage", async () => {
  const startMs = Date.parse(start);
  const readings = Array.from({ length: 61 }, (_, second) => ({
    recorded_at: new Date(startMs + second * 1000).toISOString(),
    latitude: 43 + second * 0.0001, longitude: -80,
    accuracy_m: 8, speed_mps: second === 4 ? 14 : 20,
  }));
  const upload = await request("/trip-uploads", "POST", {
    client_trip_id: randomUUID(), start_time: start, end_time: end,
    schema_version: 1, expected_gps_count: readings.length, expected_motion_count: 0,
    metadata: { requested_motion_hz: 10, motion_unit: "g", recording_mode: "foreground",
      motion_sensor_available_at_start: false, motion_gaps: [] },
  });
  assert.equal(upload.status, 201);
  const { upload_id: uploadId } = await upload.json() as { upload_id: string };
  const chunk = await request(`/trip-uploads/${uploadId}/chunks/0`, "PUT", { readings, motion_readings: [] });
  assert.equal(chunk.status, 201);
  const saved = await request(`/trip-uploads/${uploadId}/finalize`, "POST", {
    chunk_count: 1, gps_count: readings.length, motion_count: 0,
  });
  assert.equal(saved.status, 200);
  const { trip_id: id } = await saved.json() as { trip_id: string };

  const now = () => Date.parse(end);
  const provider = createTomTomSpeedLimitProvider({
    now, enabled: true, apiKey: "test-only-key",
    async fetcher(_url, options) {
      const { points } = JSON.parse(String(options?.body)) as { points: { geometry: { type: string; coordinates: number[] } }[] };
      return Response.json({
        route: [{ properties: { id: "road-a", elementType: "Road", confidence: 0.95,
          speedLimits: { value: 50, unit: "kmph", type: "Maximum" } } }],
        projectedPoints: points.map((point, index) => ({
          geometry: point.geometry,
          properties: { routeIndex: 0, snapResult: index <= 10 ? "Matched" : "Unmatched" },
        })),
      });
    },
  });
  const adapter = createRuleBasedScoringAdapter(provider, { now, gpsFallback: true });
  const scoring = createScoringService(repository, adapter, attempts, GPS_DRIVING_RULE_VERSION);
  assert.equal(await createScoringWorker(jobs, scoring).runOnce(), true);
  assert.equal((await row(id)).state, "done");

  const response = await request(`/trips/${id}/score`);
  assert.equal(response.status, 200);
  const result = await response.json() as { scoring_status: string; score: RuleBasedScore };
  assert.equal(result.scoring_status, "completed");
  assert.equal(result.score.value, 99);
  assert.equal(result.score.details.rule_version, GPS_DRIVING_RULE_VERSION);
  assert.equal(result.score.details.coverage.road_limit_fraction, 10 / 60);
  assert.equal(result.score.details.deductions.speeding, 0.5);
  assert.deepEqual(result.score.details.events.map(event => event.start_time), [readings[5].recorded_at]);
  assert.equal((await request(`/trips/${id}/score`, "GET", undefined, other)).status, 404);
  assert.deepEqual(await (await request(`/trips/${id}/score`)).json(), result);
});

test("offline chunks stay invisible until atomic finalization and resume/retry creates no second job",async()=>{
  const body={client_trip_id:randomUUID(),start_time:start,end_time:end,schema_version:1,expected_gps_count:1,expected_motion_count:0,
    metadata:{requested_motion_hz:10,motion_unit:"g",recording_mode:"foreground",motion_sensor_available_at_start:true,motion_gaps:[]}};
  const upload=(await (await request("/trip-uploads","POST",body)).json() as any).upload_id;
  await request(`/trip-uploads/${upload}/chunks/0`,"PUT",{readings:[{recorded_at:start,latitude:43,longitude:-80,accuracy_m:5,speed_mps:0}],motion_readings:[]});
  assert.equal(await worker().runOnce(),false);
  const manifest={chunk_count:1,gps_count:1,motion_count:0};
  const finalized=await request(`/trip-uploads/${upload}/finalize`,"POST",manifest);assert.equal(finalized.status,200);
  const id=(await finalized.json() as any).trip_id;
  assert.equal((await row(id)).state,"queued");
  assert.equal((await (await request(`/trip-uploads/${upload}/finalize`,"POST",manifest)).json() as any).trip_id,id);
  await worker().runOnce();
  assert.equal((await row(id)).state,"done");
  assert.equal((await (await request(`/trip-uploads/${upload}/finalize`,"POST",manifest)).json() as any).scoring_status,"insufficient_data");
  assert.equal((await row(id)).attempts,1);
});

test("a failed save transaction rolls back its scoring job too",async()=>{
  const before=(await db.query<any>("SELECT COUNT(*)::int n FROM public.scoring_jobs")).rows[0].n;
  const result=await client.rpc("save_trip_idempotent",{p_driver_id:driver,p_client_trip_id:randomUUID(),p_start_time:start,p_end_time:end,
    p_readings:[{recorded_at:start,latitude:999,longitude:0}],p_motion_readings:[]});
  assert.ok(result.error);
  assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.scoring_jobs")).rows[0].n,before);
});

test("restart recovers an expired lease and stale workers cannot complete or stop the replacement",async()=>{
  const id=await save();const old=(await jobs.claim(randomUUID())).data!;assert.ok(old);
  assert.equal(await worker().runOnce(),false,"fresh lease is protected");
  await expire(id);
  const fresh=(await jobs.claim(randomUUID())).data!;assert.notEqual(fresh.attempt_id,old.attempt_id);
  const input=(await repository.findInput(driver,id)).data!;
  const assessment=await realAdapter.score(input);
  assert.ok((await attempts.complete(driver,old.attempt_id,assessment)).error);
  assert.equal((await jobs.finish(old,"timeout")).data,false);
  assert.equal((await attempts.fail(driver,id,old.attempt_id,"timeout")).data,false);
  await createScoringService(repository,realAdapter,attempts,"rules-v1-proposed").runClaimed(driver,id,fresh.attempt_id);
  assert.equal((await row(id)).state,"done");assert.equal((await row(id)).attempts,2);
});

test("three crashed attempts stop recovery and leave an explicit failed trip",async()=>{
  const id=await save();
  for(let i=0;i<3;i++){assert.ok((await jobs.claim(randomUUID())).data);await expire(id);}
  assert.equal((await jobs.claim(randomUUID())).data,null);
  const state=await row(id);assert.equal(state.state,"stopped");assert.equal(state.attempts,3);
  assert.equal(state.scoring_status,"failed");assert.equal(state.scoring_failure_code,"service_unavailable");
  assert.equal((await request(`/trips/${id}/score/retry`,"POST")).status,202);
});

test("retryable failures back off, stop after three runs, and explicit retry is owned and rate limited",async()=>{
  const id=await save();let calls=0;
  const failing=worker({async score(){calls++;throw new ScoringProviderError("timeout","private provider details");}});
  for(let i=1;i<=3;i++){
    assert.equal(await failing.runOnce(),true);const state=await row(id);assert.equal(state.attempts,i);
    assert.equal(state.state,i===3?"stopped":"queued");
    assert.equal(await failing.runOnce(),false);
    if(i<3) await expire(id);
  }
  assert.equal(calls,3);
  assert.equal((await request(`/trips/${id}/score`,"POST")).status,409);
  assert.equal((await request(`/trips/${id}/score/retry`,"POST",undefined,other)).status,404);
  assert.equal((await request(`/trips/${id}/score/retry`,"POST")).status,202);
  assert.equal((await row(id)).attempts,0);
  await db.query("UPDATE public.trips SET scoring_status='failed',scoring_failure_code='timeout' WHERE trip_id=$1",[id]);
  const cooldown=await request(`/trips/${id}/score/retry`,"POST");assert.equal(cooldown.status,429);
  assert.equal(cooldown.headers.get("retry-after"),"60");
});

test("invalid input cannot be retried and older insufficient assessments can be upgraded",async()=>{
  const id=await save();
  await worker({async score(){throw new ScoringProviderError("invalid_input","private input");}}).runOnce();
  assert.equal((await row(id)).state,"stopped");assert.equal((await request(`/trips/${id}/score/retry`,"POST")).status,409);
  const raw=await save();await worker().runOnce();
  assert.equal((await row(raw)).state,"done");
  assert.equal((await request(`/trips/${raw}/score/retry`,"POST")).status,409);
  assert.equal((await request(`/trips/${raw}/score/rescore`,"POST")).status,202);
});

test("manual and automatic claims share ownership; two workers cannot claim the same trip",async()=>{
  const id=await save();
  const claims=await Promise.all([jobs.claim(randomUUID()),jobs.claim(randomUUID())]);
  assert.equal(claims.filter(item=>item.data).length,1);
  assert.equal((await service.submit(driver,id)).scoring_status,"processing");
  const job=claims.find(item=>item.data)!.data!;
  await service.runClaimed(driver,id,job.attempt_id);
  assert.equal((await jobs.finish(job,null)).data,false,"completion already finished the queue row");
  assert.equal((await row(id)).state,"done");
});

test("a read failure after saving cannot requeue or overwrite the persisted assessment",async()=>{
  const id=await save();
  const broken=createScoringService({...repository,async findScore(){return{data:null,error:{message:"private DB details"}};}},realAdapter,attempts,"rules-v1-proposed");
  assert.equal(await createScoringWorker(jobs,broken).runOnce(),true);
  assert.equal((await row(id)).scoring_status,"insufficient_data");assert.equal((await row(id)).state,"done");
  assert.equal(await worker().runOnce(),false);
});

test("controlled upgrade archives a demo once and never exposes it as a current real score",async()=>{
  const id=await save(),token=randomUUID();await attempts.claim(driver,id,token);
  await attempts.complete(driver,token,{trip_id:id,value:75,source:"mock",scored_at:start});
  assert.equal((await row(id)).state,"done");assert.equal(await worker().runOnce(),false);
  assert.equal((await request(`/trips/${id}/score`,"POST")).status,503);
  assert.equal((await request(`/trips/${id}/score/rescore`,"POST",undefined,other)).status,404);
  const response=await request(`/trips/${id}/score/rescore`,"POST");assert.equal(response.status,202);
  const history=await db.query<any>("SELECT * FROM public.driving_score_history WHERE trip_id=$1",[id]);
  assert.equal(history.rows.length,1);assert.equal(history.rows[0].assessment.source,"mock");
  assert.equal(Number(history.rows[0].assessment.value),75);
  assert.equal((await (await request(`/trips/${id}/score`)).json() as any).scoring_status,"pending");
  assert.equal((await jobs.finish({trip_id:id,driver_id:driver,attempt_id:token},"timeout")).data,false);
  assert.equal((await request(`/trips/${id}/score/rescore`,"POST")).status,429);
  await worker().runOnce();
  assert.equal((await (await request(`/trips/${id}/score`)).json() as any).assessment.source,"rule_based");
  assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_score_history WHERE trip_id=$1",[id])).rows[0].n,1);
});

test("expired authentication and invalid IDs cannot mutate lifecycle state",async()=>{
  const id=await save();
  for(const action of ["retry","rescore"]){
    assert.equal((await fetch(`${url}/trips/${id}/score/${action}`,{method:"POST"})).status,401);
    assert.equal((await request(`/trips/invalid/score/${action}`,"POST")).status,400);
  }
  assert.equal((await row(id)).attempts,0);
  const idB=await save(other);await worker().runOnce();await worker().runOnce();
  assert.equal((await request(`/trips/${idB}/score`)).status,404);
  assert.equal((await request(`/trips/${id}/score`,"GET",undefined,other)).status,404);
  assert.equal((await request(`/trips/${idB}/score`,"GET",undefined,other)).status,200);
});

test("worker RPCs, queue and score history are backend-only",async()=>{
  const id=await save();
  await db.exec("SET ROLE authenticated");
  try{
    for(const table of ["scoring_jobs","driving_score_history"])await assert.rejects(db.query(`SELECT * FROM public.${table}`),/permission denied/);
    await assert.rejects(db.query("SELECT public.claim_scoring_job($1)",[randomUUID()]),/permission denied/);
    await assert.rejects(db.query("SELECT public.finish_scoring_job($1,$2,NULL)",[id,randomUUID()]),/permission denied/);
    await assert.rejects(db.query("SELECT public.request_scoring_job($1,$2,'rescore')",[driver,id]),/permission denied/);
  }finally{await db.exec("RESET ROLE");}
  await db.exec("SET ROLE service_role");
  try{const claim=await jobs.claim(randomUUID());assert.equal(claim.error,null);assert.equal(claim.data?.trip_id,id);}
  finally{await db.exec("RESET ROLE");}
});

test("worker configuration is opt-in and rejects mock/disabled execution",()=>{
  assert.equal(automaticScoringEnabled("rule_based",{}),false);
  assert.equal(automaticScoringEnabled("rule_based",{AUTO_SCORING_ENABLED:"true"}),true);
  assert.throws(()=>automaticScoringEnabled("mock",{AUTO_SCORING_ENABLED:"true"}));
  assert.throws(()=>automaticScoringEnabled("disabled",{AUTO_SCORING_ENABLED:"true"}));
  assert.throws(()=>automaticScoringEnabled("rule_based",{AUTO_SCORING_ENABLED:"yes"}));
});

test("backend role can archive and rescore while an archive failure preserves the old result",async()=>{
  const id=await save(),token=randomUUID();await attempts.claim(driver,id,token);
  await attempts.complete(driver,token,{trip_id:id,value:75,source:"mock",scored_at:start});
  await db.exec(`CREATE FUNCTION public.reject_history_test() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'private failure'; END; $$;
    CREATE TRIGGER reject_history_test BEFORE INSERT ON public.driving_score_history
    FOR EACH ROW EXECUTE FUNCTION public.reject_history_test();`);
  try {
    assert.ok((await jobs.request(driver,id,"rescore")).error);
    assert.equal((await repository.findScore(driver,id)).data?.source,"mock");
    assert.equal((await row(id)).state,"done");
    assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_score_history")).rows[0].n,0);
  } finally {await db.exec("DROP TRIGGER reject_history_test ON public.driving_score_history; DROP FUNCTION public.reject_history_test();");}
  await db.exec("SET ROLE service_role");
  try {
    assert.equal((await jobs.request(driver,id,"rescore")).data,"queued");
    assert.equal(await worker().runOnce(),true);
    assert.equal((await row(id)).state,"done");
    assert.equal((await repository.findScore(driver,id)).data?.source,"rule_based");
    assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_score_history")).rows[0].n,1);
  } finally {await db.exec("RESET ROLE");}
});

test("worker does not overlap polls and stop prevents new claims",async()=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let calls=0;
  const fake={...jobs,async claim(){calls++;await held;return {data:null,error:null};}};
  const w=createScoringWorker(fake,service);const first=w.runOnce();
  assert.equal(await w.runOnce(),false);w.stop();release();await first;
  assert.equal(await w.runOnce(),false);assert.equal(calls,1);
});

test("unexpected errors and failed acknowledgements are redacted and remain recoverable",async()=>{
  const id=await save();
  const stages: string[] = [];
  const failedClaim = createScoringWorker({
    ...jobs,
    async claim() { throw new Error("private claim details"); },
  }, service, stage => stages.push(stage));
  assert.equal(await failedClaim.runOnce(), false);
  const w=createScoringWorker({...jobs,async finish(){return {data:null,error:{message:"private details"}};}},
    {async runClaimed(){throw new ScoringError(503,"secret","storage_error");}},stage => stages.push(stage));
  assert.equal(await w.runOnce(),false);
  assert.deepEqual(stages, ["claim", "finish"]);
  assert.equal((await row(id)).state,"leased");
  await expire(id);await worker().runOnce();assert.equal((await row(id)).state,"done");
});


test("a retried SQL trip with PostgreSQL microseconds persists insufficient data once", async () => {
  const id = await save();
  await db.query("UPDATE public.trips SET start_time='2026-11-23T09:52:10.123456+00:00', end_time='2026-11-23T09:53:10.123456+00:00', scoring_status='failed', scoring_failure_code='timeout' WHERE trip_id=$1", [id]);
  await db.query("UPDATE public.scoring_jobs SET state='stopped', attempts=3, failure_code='timeout' WHERE trip_id=$1", [id]);
  // Return SQL text rather than JS Date: PostgREST retains all six fractional digits.
  const rawRepository: ScoringRepository = { ...repository, async findInput(owner, tripId) {
    const result = await db.query<any>(`SELECT trip_id, to_char(start_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"') start_time,
      to_char(end_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"') end_time
      FROM public.trips WHERE driver_id=$1 AND trip_id=$2`, [owner, tripId]);
    return { data: { ...result.rows[0], readings: [], motion_readings: [] }, error: null };
  } };
  assert.equal((await request(`/trips/${id}/score/retry`, "POST")).status, 202);
  const runner = createScoringWorker(jobs, createScoringService(rawRepository, realAdapter, attempts, "rules-v1-proposed"));
  assert.equal(await runner.runOnce(), true);
  const assessment = await (await request(`/trips/${id}/score`)).json() as any;
  assert.equal(assessment.scoring_status, "insufficient_data");
  assert.equal(assessment.score, null);
  assert.equal(assessment.assessment.details.coverage.trip_seconds, 60);
  assert.equal((await row(id)).state, "done");
  assert.equal((await row(id)).attempts, 1);
  assert.equal(await runner.runOnce(), false);
  assert.deepEqual(await (await request(`/trips/${id}/score`)).json(), assessment);
});
