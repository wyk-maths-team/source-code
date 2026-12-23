#!/usr/bin/env node
// Curated fallback vectors for the final few problems where every model pass produced unusable output.
import fs from 'node:fs'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const curated = {
  CMO2605: ['combinatorics.extremal.extremal-principle','combinatorics.extremal.global','algebra.inequality.estimates'],
  G0003: ['geometry.plane.isosceles-triangle','geometry.plane.congruence-similarity','geometry.circle.angle','geometry.plane.auxiliary-line'],
  UN0073: ['geometry.analytic.transform','geometry.analytic.locus','geometry.plane.auxiliary-line'],
  G0007: ['geometry.circle.angle','geometry.circle.inscribed','geometry.plane.congruence-similarity','geometry.plane.auxiliary-line'],
  G0009: ['geometry.circle.angle','geometry.circle.inscribed','geometry.plane.auxiliary-line'],
  UN0078: ['misc.calculus.integration','misc.real-analysis','algebra.function.exponential'],
  G0011: ['geometry.plane.median-length-theorem','geometry.circle.angle','geometry.plane.congruence-similarity'],
  G0012: ['geometry.plane.triangle-midsegment','geometry.plane.center','geometry.circle.angle','geometry.plane.congruence-similarity'],
  G0013: ['geometry.circle.tangent-radius','geometry.plane.angle-bisector-theorem','geometry.circle.inscribed','geometry.plane.auxiliary-line'],
  G0014: ['geometry.plane.center','geometry.plane.angle-bisector-theorem','geometry.plane.auxiliary-line'],
  B01C002Q136: ['geometry.plane.quadrilateral-properties','geometry.plane.auxiliary-line','algebra.inequality.triangle','algebra.inequality.cauchy'],
  B01C003Q22: ['geometry.trigonometry.inequality','algebra.inequality.triangle','geometry.trigonometry.ratio'],
  G0015: ['geometry.plane.quadrilateral-properties','geometry.circle.angle','geometry.plane.auxiliary-line'],
  MC21S311: ['geometry.plane.congruence-similarity','geometry.plane.pythagorean-theorem','geometry.area.mensuration'],
  MC23S216: ['geometry.circle.angle','geometry.circle.chord-arc','geometry.plane.angle','geometry.plane.pythagorean-theorem'],
  MC25S215: ['geometry.plane.congruence-similarity','geometry.plane.isosceles-triangle','geometry.trigonometry.ratio'],
  MC26P640: ['combinatorics.extremal.extremal-principle','combinatorics.counting.rule','combinatorics.extremal.pigeonhole'],
};
const client = new MongoClient(process.env.MONGODB_URI); await client.connect(); const db = client.db(process.env.MONGODB_DB || 'wyk_math');
const skills = await db.collection('skills').find({}).toArray(); const parents=new Set(skills.map(s=>s.parent).filter(Boolean)); const leaves=new Set(skills.filter(s=>!parents.has(s.id)).map(s=>s.id));
for(const [pid,ids] of Object.entries(curated)) for(const id of ids) if(!leaves.has(id)) throw new Error(pid+' bad leaf '+id);
const probs=await db.collection('problems').find({id:{$in:Object.keys(curated)}},{projection:{_id:0,id:1,tags:1,difficulty:1,public:1}}).toArray(); const byId=new Map(probs.map(p=>[p.id,p])); const now=new Date();
const docs=Object.entries(curated).map(([pid,ids])=>{const p=byId.get(pid); if(!p)return null; const depths={},confidence={},support={},modelSupport={}; ids.forEach((id,i)=>{depths[id]=i===0?3:2; confidence[id]=0.82-i*0.04; support[id]=1; modelSupport[id]=['manual-curated'];});
return {problemId:pid,skills:ids,depths,confidence,support,modelSupport,modelVotes:1,models:['manual-curated'],tags:p.tags||[],difficulty:Number(p.difficulty)||0,public:p.public!==false,source:'manual-curated',model:'lead-curator',consensus:{method:'curated-fallback',votesRequired:1,validResponses:1,taxonomyVersion:'2026.12-consensus-v2',generatedAt:now},updatedAt:now};}).filter(Boolean);
if(!process.argv.includes('--apply')){console.log(JSON.stringify(docs,null,1));await client.close();process.exit(0);}
const ops=docs.map(d=>({updateOne:{filter:{problemId:d.problemId},update:{$set:d},upsert:true}})); const r=await db.collection('problem_vectors').bulkWrite(ops); console.log(JSON.stringify({curated:docs.length,modified:r.modifiedCount,upserted:r.upsertedCount,totalVectors:await db.collection('problem_vectors').countDocuments()})); await client.close();
